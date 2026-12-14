// Envío de la tipificación de cada gestión al sistema de ndial (Cobranzas Perú).
//
// Solo se envía cuando la ficha se abrió desde ndial, que manda el usuario del agente en la URL:
//   #/admin/vcdial/<DNI>/<telefono>/<user>   ->  llega aquí como vicidial.ndial_user
//
// Datos que se envían:
//   cod_usuario      -> usuario del agente en ndial (de la URL)
//   cod_tipificacion -> IDEFECTO de la gestión (el "EFECTO" del formulario)
//   fecha_agenda     -> "Programar gestión" (yyyy-MM-dd HH:mm:ss) o "" si no se programó
//   observacion      -> observación de la gestión
//   cerrar           -> 1 siempre, hasta que se haga la integración completa
//
// ndial responde HTTP 200 tanto si libera al agente como si no; lo que cuenta es "status":
//   {"status":true,"msg":{"evento":"liberar"}}           -> agente liberado
//   {"status":false,"msg":"estado actual hablando"}      -> el agente sigue en llamada
//
// Se llama ANTES de grabar la gestión (ver saveGestion): si ndial no libera al agente, no se graba,
// para que el gestor cuelgue primero y luego guarde. Si ndial no responde, la gestión se graba igual.
//
// Configuración (.env). Sin NDIAL_TIPIFICAR_URL no se envía nada:
//   NDIAL_TIPIFICAR_URL      https://.../api/cliente_api_cobranzas_peru/tipificar/
//   NDIAL_API_TIMEOUT_MS     tiempo máximo de espera (por defecto 10000)
//
// El certificado de portal.ndial.online:8072 no envía la cadena intermedia y Node lo rechaza
// ("unable to verify the first certificate"), así que no se verifica, igual que con la API de Autoplan.

const axios = require("axios");
const https = require("https");

const httpsAgent = new https.Agent({ rejectUnauthorized: false });

// Resultado de la llamada a ndial
const NDIAL = {
  LIBERADO: "LIBERADO", // ndial liberó al agente: se graba la gestión y se cierra la ficha
  HABLANDO: "HABLANDO", // el agente sigue en llamada: no se graba
  RECHAZADO: "RECHAZADO", // ndial rechazó por otro motivo: no se graba
  SIN_RESPUESTA: "SIN_RESPUESTA", // ndial no respondió o falló su servidor: se graba igual
};

const limpiar = (v, max) => {
  if (v === undefined || v === null) return "";
  const s = String(v).trim();
  // VICIdial deja "--A--campo--B--" cuando la variable no tiene valor
  if (!s || /^--A--.*--B--$/.test(s)) return "";
  return s.substring(0, max);
};

const armarPayload = ({ user, idEfecto, fechaAgenda, observacion }) => ({
  cod_usuario: limpiar(user, 100),
  cod_tipificacion: parseInt(idEfecto, 10),
  fecha_agenda: fechaAgenda || "",
  observacion: limpiar(observacion, 500),
  cerrar: 1,
});

const textoMsg = (msg) => (typeof msg === "string" ? msg : JSON.stringify(msg || ""));

// Interpreta la respuesta de ndial (cuerpo de una respuesta HTTP 2xx)
const interpretarRespuesta = (body) => {
  if (!body || typeof body.status !== "boolean") return NDIAL.SIN_RESPUESTA;
  if (body.status === true) return NDIAL.LIBERADO;
  return /hablando/i.test(textoMsg(body.msg)) ? NDIAL.HABLANDO : NDIAL.RECHAZADO;
};

// Devuelve null si no corresponde enviar (sin URL configurada o sin usuario/efecto);
// si no, { resultado: NDIAL.*, msg } con el mensaje que devolvió ndial (solo para el log).
const enviarTipificacionNdial = async ({ referencia, user, idEfecto, fechaAgenda, observacion }) => {
  const url = process.env.NDIAL_TIPIFICAR_URL;
  if (!url) return null;

  const data = armarPayload({ user, idEfecto, fechaAgenda, observacion });
  if (!data.cod_usuario || !Number.isFinite(data.cod_tipificacion)) return null;

  const config = {
    headers: { "Content-Type": "application/json" },
    timeout: parseInt(process.env.NDIAL_API_TIMEOUT_MS || "10000", 10),
    httpsAgent,
  };

  try {
    const response = await axios.post(url, data, config);
    const resultado = interpretarRespuesta(response.data);
    console.log(`[ndial] ${referencia} -> ${resultado}:`, JSON.stringify(data), "->", response.status, JSON.stringify(response.data));
    return { resultado, msg: response.data ? textoMsg(response.data.msg) : "" };
  } catch (error) {
    const status = error.response ? error.response.status : null;
    const detalle = error.response ? `${status} ${JSON.stringify(error.response.data)}` : error.message;
    // 4xx: ndial respondió y rechazó la petición. Sin respuesta, timeout o 5xx: no se detiene la operación.
    const resultado = status && status < 500 ? NDIAL.RECHAZADO : NDIAL.SIN_RESPUESTA;
    console.error(`[ndial] ${referencia} -> ${resultado}:`, JSON.stringify(data), "->", detalle);
    return { resultado, msg: detalle };
  }
};

module.exports = { enviarTipificacionNdial, armarPayload, interpretarRespuesta, NDIAL };
