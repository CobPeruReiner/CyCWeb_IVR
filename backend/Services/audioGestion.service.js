// Enlace entre cada gestión (gestion_tmk) y la grabación de su llamada en VICIdial.
//
// Cómo funciona:
// 1. Al grabar una gestión abierta desde VICIdial se anota una fila PENDIENTE en
//    gestion_llamada_audio con lo que llegó en la URL (lead_id, teléfono, usuario, ip, epoch).
// 2. Se busca la grabación en VICIdial (recording_log + call_log). VICIdial crea la fila de
//    recording_log apenas empieza a grabar, pero el MP3 (location) y la duración se completan
//    después de colgar, por eso un proceso periódico vuelve a intentar las PENDIENTE.
// 3. Si tras HORAS_LIMITE no aparece el audio, la fila queda como SIN_AUDIO.
//
// Nada de esto modifica gestion_tmk, y si falla nunca impide grabar la gestión.

const moment = require("moment-timezone");
const { QueryTypes } = require("sequelize");
const { db } = require("../config/database_v1");
const { dbAmarillo } = require("../config/database_amarillo");

const TZ = "America/Lima";
const TABLA = "gestion_llamada_audio";
const HORAS_LIMITE = parseInt(process.env.AUDIO_HORAS_LIMITE || "24", 10);
const MINUTOS_JOB = parseInt(process.env.AUDIO_JOB_MINUTOS || "5", 10);
const LOTE_JOB = 200;

const ahoraLima = () => moment().tz(TZ).format("YYYY-MM-DD HH:mm:ss");
const aEntero = (v) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const limpiar = (v, max) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  // VICIdial deja "--A--campo--B--" cuando la variable no tiene valor
  if (!s || /^--A--.*--B--$/.test(s)) return null;
  return s.substring(0, max);
};

const tipoLlamada = (callerCode) => {
  if (!callerCode) return null;
  if (callerCode.startsWith("M")) return "MANUAL";
  if (callerCode.startsWith("V")) return "PREDICTIVO";
  return "OTRO";
};

/**
 * Busca en VICIdial la grabación que corresponde a la fila.
 * recording_log.vicidial_id es el uniqueid de call_log en llamadas predictivas
 * y el caller_code (M...) en llamadas manuales, por eso se une de las dos formas.
 */
const buscarGrabacion = async (fila) => {
  const registroEpoch = moment.tz(fila.fecha_registro, "YYYY-MM-DD HH:mm:ss", TZ).unix();
  const desde = fila.url_epoch ? fila.url_epoch - 300 : registroEpoch - 3 * 3600;
  const hasta = registroEpoch + 120;

  // Si VICIdial mandó el call_id (caller_code) o el uniqueid, se busca esa llamada exacta.
  // recording_log.vicidial_id = caller_code (MANUAL) o uniqueid (PREDICTIVO).
  const exacta = Boolean(fila.caller_code || fila.uniqueid);
  const filtro = exacta
    ? "AND (r.vicidial_id IN (:cc, :uid) OR cu.caller_code = :cc)"
    : `${fila.vicidial_user ? "AND r.user = :usuario" : ""} AND r.start_epoch BETWEEN :desde AND :hasta`;

  const [grabacion] = await dbAmarillo.query(
    `
    SELECT
      r.recording_id,
      r.vicidial_id,
      r.channel,
      r.filename,
      r.location,
      r.start_epoch          AS rec_start_epoch,
      r.end_epoch            AS rec_end_epoch,
      r.length_in_sec        AS rec_length,
      DATE_FORMAT(r.start_time, '%Y-%m-%d %H:%i:%s') AS rec_start_time,
      COALESCE(cu.uniqueid, cc.uniqueid)         AS uniqueid,
      COALESCE(cu.caller_code, cc.caller_code)   AS caller_code,
      COALESCE(cu.start_epoch, cc.start_epoch)   AS call_start_epoch,
      DATE_FORMAT(COALESCE(cu.start_time, cc.start_time), '%Y-%m-%d %H:%i:%s') AS call_start_time
    FROM recording_log r
    LEFT JOIN call_log cu ON cu.uniqueid = r.vicidial_id
    LEFT JOIN call_log cc ON cc.caller_code = r.vicidial_id
    WHERE r.lead_id = :lead
      ${filtro}
    ORDER BY r.start_epoch DESC
    LIMIT 1
    `,
    {
      replacements: {
        lead: fila.lead_id,
        usuario: fila.vicidial_user,
        desde,
        hasta,
        cc: fila.caller_code || "-",
        uid: fila.uniqueid || "-",
      },
      type: QueryTypes.SELECT,
    },
  );

  return grabacion || null;
};

const datosDesdeGrabacion = (g) => {
  const vid = g.vicidial_id || "";
  const esCodigo = /^[MV]/.test(vid);
  const callerCode = g.caller_code || (esCodigo ? vid : null);
  const uniqueid = g.uniqueid || (!esCodigo && vid ? vid : null);
  // (si VICIdial no lo devolvió, se conserva lo que llegó en la URL; ver resolverFila)

  const conversacion = g.rec_length != null ? Number(g.rec_length) : null;
  const timbrado =
    g.call_start_epoch && g.rec_start_epoch ? Math.max(0, Number(g.rec_start_epoch) - Number(g.call_start_epoch)) : null;
  let total = null;
  if (g.call_start_epoch && g.rec_end_epoch) total = Math.max(0, Number(g.rec_end_epoch) - Number(g.call_start_epoch));
  else if (conversacion != null) total = conversacion + (timbrado || 0);
  // por redondeo de segundos el total nunca debe ser menor que timbrado + conversación
  if (total != null && conversacion != null) total = Math.max(total, conversacion + (timbrado || 0));

  return {
    recording_id: g.recording_id,
    vicidial_id: limpiar(vid, 20),
    uniqueid: limpiar(uniqueid, 20),
    caller_code: limpiar(callerCode, 20),
    channel: limpiar(g.channel, 100),
    tipo_llamada: tipoLlamada(callerCode),
    inicio_llamada: g.call_start_time || g.rec_start_time || null,
    seg_timbrado: timbrado,
    seg_conversacion: conversacion,
    seg_total: total,
    filename: limpiar(g.filename, 100),
    location: limpiar(g.location, 255),
  };
};

/** Intenta completar una fila PENDIENTE. Devuelve la fila actualizada. */
const resolverFila = async (fila) => {
  if (!dbAmarillo || !fila || fila.estado !== "PENDIENTE") return fila;

  const vencida = moment.tz(fila.fecha_registro, "YYYY-MM-DD HH:mm:ss", TZ).add(HORAS_LIMITE, "hours").isBefore(moment());

  const g = await buscarGrabacion(fila);
  const datos = g ? datosDesdeGrabacion(g) : {};
  if (!datos.caller_code && fila.caller_code) datos.caller_code = fila.caller_code;
  if (!datos.uniqueid && fila.uniqueid) datos.uniqueid = fila.uniqueid;
  if (!datos.tipo_llamada) datos.tipo_llamada = tipoLlamada(datos.caller_code || fila.caller_code);
  const listo = Boolean(datos.location);

  let estado = "PENDIENTE";
  if (listo) estado = "ENLAZADO";
  else if (vencida) estado = "SIN_AUDIO";

  const campos = { ...datos, estado, fecha_enlace: listo ? ahoraLima() : null };
  const sets = Object.keys(campos).map((k) => `${k} = :${k}`);

  await db.query(`UPDATE ${TABLA} SET ${sets.join(", ")}, intentos = intentos + 1 WHERE id = :id`, {
    replacements: { ...campos, id: fila.id },
    type: QueryTypes.UPDATE,
  });

  return { ...fila, ...campos, intentos: (fila.intentos || 0) + 1 };
};

const COLUMNAS = `
  id, id_gestion, lead_id, phone_number, vicidial_user, server_ip, url_epoch,
  recording_id, vicidial_id, uniqueid, caller_code, tipo_llamada,
  DATE_FORMAT(inicio_llamada, '%Y-%m-%d %H:%i:%s') AS inicio_llamada,
  seg_timbrado, seg_conversacion, seg_total, filename, location, estado, intentos,
  DATE_FORMAT(fecha_registro, '%Y-%m-%d %H:%i:%s') AS fecha_registro,
  DATE_FORMAT(fecha_enlace, '%Y-%m-%d %H:%i:%s') AS fecha_enlace
`;

/**
 * Se llama justo después del INSERT a gestion_tmk.
 * `vicidial` = { lead_id, phone_number, user, server_ip, epoch } que llegó en la URL.
 */
const registrarLlamadaGestion = async ({ idGestion, identificador, idCartera, idPersonal, vicidial }) => {
  try {
    const leadId = aEntero(vicidial && vicidial.lead_id);
    if (!aEntero(idGestion) || !leadId) return null;

    const [id] = await db.query(
      `INSERT INTO ${TABLA}
        (id_gestion, identificador, id_cartera, idpersonal, lead_id, phone_number, vicidial_user,
         server_ip, url_epoch, caller_code, uniqueid, tipo_llamada, estado, intentos, fecha_registro)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDIENTE', 0, ?)`,
      {
        replacements: [
          aEntero(idGestion),
          limpiar(identificador, 50),
          aEntero(idCartera),
          aEntero(idPersonal),
          leadId,
          limpiar(vicidial.phone_number, 20),
          limpiar(vicidial.user, 20),
          limpiar(vicidial.server_ip, 15),
          aEntero(vicidial.epoch),
          limpiar(vicidial.call_id, 20),
          limpiar(vicidial.uniqueid, 20),
          tipoLlamada(limpiar(vicidial.call_id, 20)),
          ahoraLima(),
        ],
        type: QueryTypes.INSERT,
      },
    );

    // Primer intento en segundo plano: no hace esperar al asesor.
    obtenerAudioGestion(aEntero(idGestion)).catch((e) => console.error("[audio] primer intento:", e.message));
    return id;
  } catch (error) {
    console.error("[audio] No se pudo registrar la llamada de la gestión", idGestion, error.message);
    return null;
  }
};

/** Devuelve el audio de una gestión; si está pendiente, intenta completarlo en el momento. */
const obtenerAudioGestion = async (idGestion) => {
  const [fila] = await db.query(`SELECT ${COLUMNAS} FROM ${TABLA} WHERE id_gestion = ? ORDER BY id DESC LIMIT 1`, {
    replacements: [idGestion],
    type: QueryTypes.SELECT,
  });
  if (!fila) return null;
  return fila.estado === "PENDIENTE" ? resolverFila(fila) : fila;
};

/** Audios de varias gestiones (para el historial). Si la tabla no existe devuelve {}. */
const audiosPorGestiones = async (ids) => {
  const lista = (ids || []).map(aEntero).filter(Boolean);
  if (!lista.length) return {};
  try {
    const filas = await db.query(
      `SELECT id_gestion, estado, location, tipo_llamada, seg_timbrado, seg_conversacion, seg_total
         FROM ${TABLA} WHERE id_gestion IN (:lista) ORDER BY id`,
      { replacements: { lista }, type: QueryTypes.SELECT },
    );
    return filas.reduce((acc, f) => ({ ...acc, [f.id_gestion]: f }), {});
  } catch (error) {
    console.error("[audio] audiosPorGestiones:", error.message);
    return {};
  }
};

/** Proceso periódico: completa las filas PENDIENTE. */
let corriendo = false;
const procesarPendientes = async () => {
  if (corriendo || !dbAmarillo) return;
  corriendo = true;
  try {
    const pendientes = await db.query(
      `SELECT ${COLUMNAS} FROM ${TABLA} WHERE estado = 'PENDIENTE' ORDER BY fecha_registro LIMIT ${LOTE_JOB}`,
      { type: QueryTypes.SELECT },
    );
    let enlazados = 0;
    for (const fila of pendientes) {
      try {
        const r = await resolverFila(fila);
        if (r.estado === "ENLAZADO") enlazados++;
      } catch (e) {
        console.error("[audio] fila", fila.id, e.message);
      }
    }
    if (pendientes.length) console.log(`[audio] pendientes revisados: ${pendientes.length}, enlazados: ${enlazados}`);
  } catch (error) {
    console.error("[audio] procesarPendientes:", error.message);
  } finally {
    corriendo = false;
  }
};

const iniciarProcesoAudios = () => {
  if (!dbAmarillo) {
    console.warn("[audio] Sin conexión a VICIdial (DB_HOST_AMARILLO); no se enlazarán audios.");
    return;
  }
  if (MINUTOS_JOB <= 0) return;
  setInterval(procesarPendientes, MINUTOS_JOB * 60 * 1000);
  console.log(`[audio] Proceso de enlace de audios cada ${MINUTOS_JOB} min.`);
};

module.exports = {
  registrarLlamadaGestion,
  obtenerAudioGestion,
  audiosPorGestiones,
  procesarPendientes,
  iniciarProcesoAudios,
  // expuestas para pruebas
  buscarGrabacion,
  datosDesdeGrabacion,
};
