// Datos de la llamada de VICIdial que llegan en el "Formulario Web".
// Formato de producción (Efectiva):
//   #/admin/vcdial/<vendor_lead_code = DNI>/<phone_number>?lead_id=..&epoch=..&call_id=..&uniqueid=..&server_ip=..&user=..
// Formato ndial (Cobranzas Perú): el usuario del agente va como 3er segmento:
//   #/admin/vcdial/<DNI>/<phone_number>/<user>
// VICIdial agrega al final todas sus variables; algunas se repiten (p. ej. user= vacío al final),
// por eso se toma el primer valor válido de cada una.
// Se leen de la dirección actual al grabar la gestión, para enlazarla con su audio.

const valido = (v) => {
    if (v === undefined || v === null) return null;
    let s = String(v);
    try {
        s = decodeURIComponent(s);
    } catch (e) {
        /* se deja tal cual */
    }
    s = s.trim();
    // VICIdial deja "--A--campo--B--" cuando la variable no existe o no tiene valor
    if (!s || /--A--.*--B--/.test(s)) return null;
    return s;
};

const primero = (params, ...nombres) => {
    for (const n of nombres) {
        for (const v of params.getAll(n)) {
            const ok = valido(v);
            if (ok) return ok;
        }
    }
    return null;
};

export const getVicidialCall = () => {
    const hash = window.location.hash || "";
    const match = hash.match(/^#\/admin\/vcdial\/([^/?]*)(?:\/([^/?]*))?(?:\/([^/?]*))?\/?(\?.*)?$/);
    if (!match) return null;

    const params = new URLSearchParams(match[4] || "");
    const pathId = valido(match[1]);
    // Usuario del agente en ndial: 3er segmento de la ruta (#/admin/vcdial/<DNI>/<telefono>/<user>) o ?user=
    const user = valido(match[3]) || primero(params, "user", "closer");

    // lead_id viene en la URL; si no, se acepta el formato anterior (lead_id en la ruta)
    let leadId = primero(params, "lead_id");
    if (!leadId && pathId && /^\d+$/.test(pathId) && !params.has("vendor_id") && !user) leadId = pathId;
    if (leadId && !/^\d+$/.test(leadId)) leadId = null;
    // Sin lead_id no hay audio que enlazar, pero el usuario sí sirve para la tipificación en ndial
    if (!leadId && !user) return null;

    return {
        lead_id: leadId,
        // DNI del cliente de la llamada: se usa para comprobar que la gestión es de ese cliente
        vendor_lead_code: primero(params, "vendor_id") || (params.has("lead_id") || match[3] ? pathId : null),
        phone_number: primero(params, "phone_number", "phone") || valido(match[2]),
        server_ip: primero(params, "server_ip", "ip"),
        epoch: primero(params, "epoch"),
        user,
        // Solo el formato de ndial trae el usuario en la ruta: con esto se decide enviar la tipificación a ndial
        ndial_user: valido(match[3]),
        call_id: primero(params, "call_id"),
        uniqueid: primero(params, "uniqueid"),
    };
};

// Cierra la ficha que abrió ndial una vez que el agente fue liberado.
// window.close() solo funciona si la pestaña la abrió un script (window.open); si el navegador no la
// cierra (pestaña normal o ficha dentro de un iframe de ndial), se reemplaza por la pantalla
// "Ficha cerrada" para que no se pueda volver a grabar sobre la misma llamada.
export const RUTA_FICHA_CERRADA = "/admin/ficha-cerrada";

export const cerrarFichaNdial = () => {
    try {
        window.close();
    } catch (e) {
        /* el navegador no permite cerrarla */
    }
    setTimeout(() => {
        window.location.replace(`${window.location.pathname}${window.location.search}#${RUTA_FICHA_CERRADA}`);
    }, 300);
};
