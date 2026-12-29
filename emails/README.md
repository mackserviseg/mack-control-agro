# Correos de Mack Control Agro

Las plantillas se pegan a mano en Supabase (no se publican en la web).

1. Supabase → **Authentication → Emails → Templates**.
2. **Invite user**
   - Asunto: `Activa tu cuenta de Mack Control Agro`
   - Cuerpo: contenido completo de [invitacion.html](invitacion.html).
3. **Reset password** (lo usan los botones *Activar mi cuenta* y *¿Olvidaste tu contraseña?*)
   - Asunto: `Crea tu contraseña de Mack Control Agro`
   - Cuerpo: contenido completo de [recuperar-activar.html](recuperar-activar.html).
4. **Authentication → URL Configuration**
   - Site URL: `https://mackserviseg.github.io/mack-control-agro/`
   - Redirect URLs: la misma URL.
5. Invítate con otro correo y prueba el enlace antes de invitar a la granja.

## Límite de envíos (importante para el primer día)

El servidor de correo de Supabase es solo para pruebas (pocos correos por hora). Para invitar a 20 personas conecte un SMTP propio en **Project Settings → Authentication → SMTP Settings**. Con Brevo (plan gratuito):

| Campo | Valor |
|---|---|
| Host | `smtp-relay.brevo.com` (no `https://brevo.com`) |
| Port | `587` |
| Username / Password | Login y *SMTP key* que muestra Brevo en **SMTP & API** |
| Sender email | Correo verificado en Brevo |

Luego ajuste **Authentication → Rate Limits**.

> Con un remitente @gmail.com es probable que el correo caiga en spam (Gmail, Yahoo y Outlook exigen dominio autenticado). Un dominio propio con SPF, DKIM y DMARC lo resuelve y además permite usar Cloudflare.
