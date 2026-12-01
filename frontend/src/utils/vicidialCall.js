// Datos de la llamada de VICIdial que llegan en el "Formulario Web".
// Formato de producción (Efectiva):
//   #/admin/vcdial/<vendor_lead_code = DNI>/<phone_number>?lead_id=..&epoch=..&call_id=..&uniqueid=..&server_ip=..&user=..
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
    const match = hash.match(/^#\/admin\/vcdial\/([^/?]*)(?:\/([^/?]*))?\/?(\?.*)?$/);
    if (!match) return null;

    const params = new URLSearchParams(match[3] || "");
    const pathId = valido(match[1]);

    // lead_id viene en la URL; si no, se acepta el formato anterior (lead_id en la ruta)
    let leadId = primero(params, "lead_id");
    if (!leadId && pathId && /^\d+$/.test(pathId) && !params.has("vendor_id")) leadId = pathId;
    if (!leadId || !/^\d+$/.test(leadId)) return null;

    return {
        lead_id: leadId,
        // DNI del cliente de la llamada: se usa para comprobar que la gestión es de ese cliente
        vendor_lead_code: primero(params, "vendor_id") || (params.has("lead_id") ? pathId : null),
        phone_number: primero(params, "phone_number", "phone") || valido(match[2]),
        server_ip: primero(params, "server_ip", "ip"),
        epoch: primero(params, "epoch"),
        user: primero(params, "user", "closer"),
        call_id: primero(params, "call_id"),
        uniqueid: primero(params, "uniqueid"),
    };
};
