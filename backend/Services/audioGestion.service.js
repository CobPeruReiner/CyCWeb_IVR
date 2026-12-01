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

// VICIdial primero deja la grabación como .wav temporal en /RECORDINGS/ y, al convertirla,
// la mueve a /RECORDINGS/MP3/...mp3 y actualiza "location". Solo el MP3 es definitivo.
const esAudioFinal = (location) => Boolean(location) && /.mp3$/i.test(String(location).split("?")[0]);

// Una fila ENLAZADO con un .wav temporal vuelve a revisarse
const necesitaRevision = (fila) =>
  fila && (fila.estado === "PENDIENTE" || (fila.estado === "ENLAZADO" && !esAudioFinal(fila.location)));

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
  if (!dbAmarillo || !necesitaRevision(fila)) return fila;

  const vencida = moment.tz(fila.fecha_registro, "YYYY-MM-DD HH:mm:ss", TZ).add(HORAS_LIMITE, "hours").isBefore(moment());

  const g = await buscarGrabacion(fila);
  const datos = g ? datosDesdeGrabacion(g) : {};
  if (!datos.caller_code && fila.caller_code) datos.caller_code = fila.caller_code;
  if (!datos.uniqueid && fila.uniqueid) datos.uniqueid = fila.uniqueid;
  if (!datos.tipo_llamada) datos.tipo_llamada = tipoLlamada(datos.caller_code || fila.caller_code);
  const listo = esAudioFinal(datos.location);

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
 * ¿La gestión es del mismo cliente que abrió VICIdial?
 * Compara el DNI que llegó en la ficha (vendor_lead_code) con el documento o el
 * identificador del cliente gestionado. Si no hay DNI para comparar, se acepta.
 */
const esClienteDeLaLlamada = async ({ idTable, identificador, dni }) => {
  const documento = limpiar(dni, 50);
  if (!documento || !aEntero(idTable) || !identificador) return true;
  try {
    const [tabla] = await db.query("SELECT nombre FROM tabla_log WHERE id = ?", {
      replacements: [aEntero(idTable)],
      type: QueryTypes.SELECT,
    });
    if (!tabla || !/^[A-Za-z0-9_]+$/.test(tabla.nombre)) return true;

    const [fila] = await db.query(
      `SELECT COUNT(*) AS n FROM ${tabla.nombre}
        WHERE identificador = :ident
          AND (documento = :dni OR identificador = :dni
               OR TRIM(LEADING '0' FROM documento) = TRIM(LEADING '0' FROM :dni))`,
      { replacements: { ident: identificador, dni: documento }, type: QueryTypes.SELECT },
    );
    return Number(fila.n) > 0;
  } catch (error) {
    // Si no se puede comprobar, no se bloquea el enlace
    console.error("[audio] No se pudo comparar el DNI:", error.message);
    return true;
  }
};

/**
 * Se llama justo después del INSERT a gestion_tmk.
 * `vicidial` = { lead_id, vendor_lead_code, phone_number, user, server_ip, epoch, call_id, uniqueid } de la URL.
 * Si la gestión es de otro cliente (el gestor buscó a otro en la misma ficha), se anota
 * como NO_COINCIDE y no se le une audio (queda para auditoría).
 */
const registrarLlamadaGestion = async ({ idGestion, idTable, identificador, idCartera, idPersonal, vicidial }) => {
  try {
    const leadId = aEntero(vicidial && vicidial.lead_id);
    if (!aEntero(idGestion) || !leadId) return null;

    const coincide = await esClienteDeLaLlamada({ idTable, identificador, dni: vicidial.vendor_lead_code });
    const estadoInicial = coincide ? "PENDIENTE" : "NO_COINCIDE";
    if (!coincide) {
      console.warn(
        `[audio] Gestión ${idGestion}: el cliente ${identificador} no es el de la llamada (DNI ${vicidial.vendor_lead_code}); no se une audio.`,
      );
    }

    const [id] = await db.query(
      `INSERT INTO ${TABLA}
        (id_gestion, identificador, id_cartera, idpersonal, lead_id, phone_number, vicidial_user,
         server_ip, url_epoch, caller_code, uniqueid, tipo_llamada, estado, intentos, fecha_registro)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '${estadoInicial}', 0, ?)`,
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
    if (coincide) {
      obtenerAudioGestion(aEntero(idGestion)).catch((e) => console.error("[audio] primer intento:", e.message));
    }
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
  return necesitaRevision(fila) ? resolverFila(fila) : fila;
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
      `SELECT ${COLUMNAS} FROM ${TABLA}
        WHERE estado = 'PENDIENTE' OR (estado = 'ENLAZADO' AND (location IS NULL OR location NOT LIKE '%.mp3'))
        ORDER BY fecha_registro LIMIT ${LOTE_JOB}`,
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

// ======================= AUDITORÍA: llamadas con grabación sin gestión =======================

/**
 * Grabaciones de VICIdial de un día que no tienen gestión enlazada en el CyC Web.
 * Se cruzan por recording_id, caller_code o uniqueid. Las gestiones NO_COINCIDE
 * (gestión de otro cliente en la ficha de la llamada) se informan aparte.
 * El día se filtra por el nombre del archivo (empieza con AAAAMMDD-), que tiene índice.
 */
const llamadasSinGestion = async ({ fecha, usuario, campana, minSeg }) => {
  if (!dbAmarillo) throw new Error("Sin conexión a VICIdial");
  const dia = moment.tz(fecha, "YYYY-MM-DD", TZ);
  if (!dia.isValid()) throw new Error("Fecha inválida");

  const filtros = [];
  const rep = { prefijo: `${dia.format("YYYYMMDD")}-%` };
  if (usuario) {
    filtros.push("AND r.user = :usuario");
    rep.usuario = String(usuario).trim();
  }
  if (campana) {
    filtros.push("AND r.filename LIKE :campana");
    rep.campana = `%\\_${String(campana).trim()}\\_%`;
  }

  const grabaciones = await dbAmarillo.query(
    `
    SELECT
      r.recording_id, r.lead_id, r.user, u.full_name AS nombre_usuario, r.vicidial_id,
      DATE_FORMAT(r.start_time, '%Y-%m-%d %H:%i:%s') AS inicio,
      r.length_in_sec AS segundos, r.filename,
      l.vendor_lead_code AS dni, l.phone_number AS telefono, l.list_id
    FROM recording_log r
    LEFT JOIN vicidial_list l ON l.lead_id = r.lead_id
    LEFT JOIN vicidial_users u ON u.user = r.user
    WHERE r.filename LIKE :prefijo
      ${filtros.join(" ")}
    ORDER BY r.start_time
    LIMIT 20000
    `,
    { replacements: rep, type: QueryTypes.SELECT },
  );

  // Gestiones enlazadas desde ese día (pueden grabarse horas después de la llamada)
  const enlaces = await db.query(
    `SELECT id_gestion, recording_id, caller_code, uniqueid, estado, identificador
       FROM ${TABLA}
      WHERE fecha_registro >= :desde AND fecha_registro < :hasta`,
    {
      replacements: {
        desde: dia.format("YYYY-MM-DD 00:00:00"),
        hasta: dia.clone().add(2, "days").format("YYYY-MM-DD 00:00:00"),
      },
      type: QueryTypes.SELECT,
    },
  );

  const porClave = new Map();
  enlaces.forEach((e) => {
    [e.recording_id && `r${e.recording_id}`, e.caller_code && `c${e.caller_code}`, e.uniqueid && `c${e.uniqueid}`]
      .filter(Boolean)
      .forEach((k) => porClave.set(k, [...(porClave.get(k) || []), e]));
  });

  // Para encontrar gestiones NO_COINCIDE (sin recording_id) también se necesita el caller_code
  // de las llamadas cuyo vicidial_id es un uniqueid (predictivas y algunas manuales).
  const uniqueids = grabaciones.filter((g) => g.vicidial_id && !/^[MV]/.test(g.vicidial_id)).map((g) => g.vicidial_id);
  const callerPorUid = new Map();
  for (let i = 0; i < uniqueids.length; i += 1000) {
    const lote = uniqueids.slice(i, i + 1000);
    const filas = await dbAmarillo.query("SELECT uniqueid, caller_code FROM call_log WHERE uniqueid IN (:lote)", {
      replacements: { lote },
      type: QueryTypes.SELECT,
    });
    filas.forEach((f) => callerPorUid.set(f.uniqueid, f.caller_code));
  }

  const minimo = aEntero(minSeg) || 0;
  const resumen = {};
  const detalle = [];

  grabaciones.forEach((g) => {
    const claves = [`r${g.recording_id}`, g.vicidial_id && `c${g.vicidial_id}`, callerPorUid.get(g.vicidial_id) && `c${callerPorUid.get(g.vicidial_id)}`].filter(Boolean);
    const gestiones = claves.flatMap((k) => porClave.get(k) || []);
    const validas = gestiones.filter((e) => e.estado !== "NO_COINCIDE");

    const r = (resumen[g.user] = resumen[g.user] || {
      usuario: g.user,
      nombre_usuario: g.nombre_usuario,
      llamadas: 0,
      con_gestion: 0,
      sin_gestion: 0,
      otro_cliente: 0,
    });
    r.llamadas++;
    if (validas.length) {
      r.con_gestion++;
      return;
    }
    if (g.segundos != null && Number(g.segundos) < minimo) return;

    const situacion = gestiones.length ? "GESTION_OTRO_CLIENTE" : "SIN_GESTION";
    if (gestiones.length) r.otro_cliente++;
    else r.sin_gestion++;

    const partes = (g.filename || "").split("_");
    detalle.push({
      recording_id: g.recording_id,
      inicio: g.inicio,
      usuario: g.user,
      nombre_usuario: g.nombre_usuario,
      dni: g.dni,
      telefono: g.telefono,
      campana: partes.length >= 3 ? partes[2] : null,
      segundos: g.segundos,
      lead_id: g.lead_id,
      situacion,
      gestiones_otro_cliente: gestiones.map((e) => `${e.id_gestion} (${e.identificador})`).join(", ") || null,
    });
  });

  return {
    fecha: dia.format("YYYY-MM-DD"),
    total_grabaciones: grabaciones.length,
    limite_alcanzado: grabaciones.length >= 20000,
    resumen: Object.values(resumen).sort((a, b) => b.sin_gestion + b.otro_cliente - (a.sin_gestion + a.otro_cliente)),
    detalle,
  };
};

/** Ubicación (URL del MP3) de una grabación de VICIdial por su recording_id. */
const ubicacionGrabacion = async (recordingId) => {
  if (!dbAmarillo || !aEntero(recordingId)) return null;
  const [g] = await dbAmarillo.query("SELECT recording_id, filename, location FROM recording_log WHERE recording_id = ?", {
    replacements: [aEntero(recordingId)],
    type: QueryTypes.SELECT,
  });
  return g || null;
};

module.exports = {
  llamadasSinGestion,
  ubicacionGrabacion,
  registrarLlamadaGestion,
  obtenerAudioGestion,
  audiosPorGestiones,
  procesarPendientes,
  iniciarProcesoAudios,
  // expuestas para pruebas
  esClienteDeLaLlamada,
  buscarGrabacion,
  datosDesdeGrabacion,
};
