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
// Configuración (.env). Sin NDIAL_TIPIFICAR_URL no se envía nada:
//   NDIAL_TIPIFICAR_URL      https://.../api/cliente_api_cobranzas_peru/tipificar/
//   NDIAL_API_TIMEOUT_MS     tiempo máximo de espera (por defecto 10000)
//
// El certificado de portal.ndial.online:8072 no envía la cadena intermedia y Node lo rechaza
// ("unable to verify the first certificate"), así que no se verifica, igual que con la API de Autoplan.
//
// Si falla, la gestión ya quedó grabada en el CyC Web: solo se registra el error en el log.

const axios = require("axios");
const https = require("https");

const httpsAgent = new https.Agent({ rejectUnauthorized: false });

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

const enviarTipificacionNdial = async ({ idGestion, user, idEfecto, fechaAgenda, observacion }) => {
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
    console.log(`[ndial] gestión ${idGestion} tipificada:`, JSON.stringify(data), "->", response.status, JSON.stringify(response.data));
    return response.data;
  } catch (error) {
    const detalle = error.response ? `${error.response.status} ${JSON.stringify(error.response.data)}` : error.message;
    console.error(`[ndial] error al tipificar la gestión ${idGestion}:`, JSON.stringify(data), "->", detalle);
    return null;
  }
};

module.exports = { enviarTipificacionNdial, armarPayload };
