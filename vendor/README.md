# Librerías incluidas en el repositorio

Se sirven desde el propio sitio (sin CDN de terceros) para evitar ataques a la cadena de suministro,
fijar versiones y permitir el uso sin conexión.

| Archivo | Paquete npm | Versión | Licencia |
|---|---|---|---|
| qrcode.min.js | qrcodejs | 1.0.0 | MIT |
| html5-qrcode.min.js | html5-qrcode | 2.3.8 | Apache-2.0 |
| jspdf.umd.min.js | jspdf | 4.2.1 | MIT |
| jspdf.autotable.min.js | jspdf-autotable | 5.0.9 | MIT |
| lucide.min.js | lucide | 0.468.0 | ISC |
| supabase.js | @supabase/supabase-js | 2.121.0 | MIT |
| exceljs.min.js | exceljs | 4.4.0 | MIT |

Para actualizar: `npm pack <paquete>@<versión>`, copiar el archivo UMD/minificado y actualizar esta tabla
y `CACHE_NAME` en `service-worker.js`.
