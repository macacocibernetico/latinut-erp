# Latinut ERP Intelligence

Mismo dashboard que el HTML anterior (Dashboard, Tabla, Ranking, Destinos, Calibres, exportar a Excel), con estos cambios:

- **Datos en Google Sheets.** La página no trae datos; los lee de la planilla cuando entrás.
- **Login con Google.** Solo pueden entrar cuentas `@latinutsa.com`.
- **Pestaña ⬆️ Importar.** Subís el Excel o CSV del mes y se agrega a la planilla.

```
GitHub Pages (index.html, app.js…)  ──login Google──▶  Google Sheets (pestaña "Datos")
           sin datos, solo código                      solo compartida con @latinutsa.com
```

Lo que protege los datos es **con quién está compartida la planilla**. Que el código del repositorio sea público no expone ningún dato.

---

## Configuración inicial (una sola vez)

### 1. Crear la planilla
1. En el Drive de la empresa, creá una planilla vacía (por ejemplo, "Latinut ERP – Datos").
2. Compartila con **latinutsa.com**:
   - **Editor** para quienes cargan los datos de cada mes.
   - **Lector** para el resto. Pueden ver el ERP pero no importar.
3. Copiá el link de la planilla.

### 2. Crear el ID de cliente de Google (para el login)
En https://console.cloud.google.com, con tu cuenta de la empresa:
1. Creá un proyecto (por ejemplo, `latinut-erp`).
2. Andá a **APIs y servicios → Biblioteca**, buscá **Google Sheets API** y hacé clic en **Habilitar**.
3. Andá a **APIs y servicios → Pantalla de consentimiento de OAuth** y elegí tipo de usuario **Interno**. Así solo pueden entrar usuarios de latinutsa.com, y Google lo hace cumplir del lado del servidor.
4. Andá a **APIs y servicios → Credenciales → Crear credenciales → ID de cliente de OAuth**:
   - Tipo: **Aplicación web**
   - **Orígenes de JavaScript autorizados**:
     - `https://TU-USUARIO.github.io` (la URL de GitHub Pages, sin barra final ni ruta)
     - `http://localhost:8765` (opcional, para probar en tu compu)
5. Copiá el **ID de cliente** (termina en `.apps.googleusercontent.com`) y pegalo en `config.js` en `clientId`.

### 3. Publicar en GitHub Pages
1. Creá un repositorio (por ejemplo, `latinut-erp`) y subí el contenido de esta carpeta.
2. En el repo, andá a **Settings → Pages → Build and deployment**, elegí **Deploy from a branch**, rama `main` y carpeta `/ (root)`.
3. En 1 o 2 minutos queda en `https://TU-USUARIO.github.io/latinut-erp/`.

> Con el plan gratuito de GitHub, Pages requiere que el repo sea **público**. No hay problema: el repo solo tiene código. El `.gitignore` bloquea los `.csv` y `.xlsx` para que ningún dato termine ahí por error.

### 4. Primer ingreso y carga histórica
1. Abrí la URL y pegá el link de la planilla. Queda guardado en el navegador; cada usuario lo pega una sola vez. Si completás `sheetUrl` en `config.js`, nadie tiene que pegarlo.
2. Hacé clic en **Ingresar con Google**.
3. Como la planilla está vacía, entrás directo a **Importar**. Hacé clic en **Crear pestaña "Datos"**.
4. Subí `latinut_erp_datos_2022-2026.csv`, que tiene los 71.061 registros extraídos del HTML anterior. Revisá la vista previa y confirmá. La carga tarda alrededor de un minuto.

---

## Carga mensual

1. Andá a **⬆️ Importar** y elegí el Excel o CSV del mes.
2. Las columnas se detectan solas, aunque se llamen distinto: *Shipper* se toma como exportador, *Consignee* como importador, *Peso Neto (kg)* como peso, y así con las demás. Revisá la asignación:
   - Si al archivo le falta una columna (por ejemplo, Origen porque es todo de Brasil), escribí un **valor fijo**.
   - Marcá **"El peso viene en kilos"** si corresponde. Se marca solo si la columna dice *kg*.
   - Si falta FCL, se calcula como Tn ÷ 25 (aceite: ÷ 22). Es la relación que tienen los datos históricos.
3. Revisá la vista previa:
   - **⚠ ya existe**: ese mes y origen ya están cargados. Si subís igual, se duplican. Para reemplazar un mes, primero borrá esas filas en la planilla.
   - **Valores nuevos**: países, tipos o exportadores que no estaban en la base. Sirve para detectar errores de tipeo, como *ESTADOS UNIDOS* en vez de *UNITED STATES*.
   - Las filas en rojo (sin fecha, sin peso, etc.) no se suben.
4. Hacé clic en **Subir N filas a la planilla**. El dashboard se recarga con los datos nuevos.

### Archivos de Datamar (el export tal como llega)
Si subís el Excel de Datamar sin tocarlo (con columnas como `commodity_detail_bl_description` y `commodity_hs_hs6_code`), el sitio lo reconoce y lo convierte solo:
- **Se queda con maní y derivados** según la posición arancelaria: 1202 (maní sin tostar), 1508 (aceite), 2305 (expeller/harina) y 2008.11 (tostado, frito, pasta). De otras posiciones toma solo lo que en la descripción dice claramente maní, por ejemplo *peanut butter*. Descarta açaí, castañas, pulpas y mezclas de golosinas. En la vista previa se puede ver qué descartó.
- **Tipo** (RAW, BLANCHED, ROASTED, FRIED, PASTE, OIL, OILCAKE, FLOUR), **calibre** (38/42, SPLIT…) y **cosecha**: los saca de la descripción del BL.
- **FCL** = contenedores 20' + 40'. **Destino** = país de destino final. **FOB** = `measures_secex_fob`, que suele venir solo en parte de las filas.
- **Base de datos** queda como `2025-26`. Se puede cambiar en el campo de valor fijo.

Formatos que acepta: fechas `2026-10`, `15/10/2026`, `10/2026`, `202610`, `oct-26` o fecha de Excel. Números `25.100`, `1.234,5` o `1,234.5`.
Con **Descargar plantilla** bajás un CSV con las columnas estándar.

### Columnas de la pestaña "Datos"
`periodo, origen, destino, exportador, importador, tipo, calibre, fuente, toneladas, fob_usd, fcl, cosecha`

Se pueden editar a mano en la planilla. El dashboard las lee por nombre de encabezado, así que el orden no importa.

---

## Archivos
| Archivo | Qué es |
|---|---|
| `index.html` | La interfaz (la misma del ERP anterior, sin los datos embebidos) |
| `app.js` | Login, configuración, lectura de Sheets e importación |
| `app.css` | Estilos de login e importación |
| `config.js` | ID de cliente OAuth, dominio permitido y link de planilla por defecto |

Para probarlo localmente: `npx serve -l 8765` en esta carpeta. El origen `http://localhost:8765` tiene que estar autorizado en el ID de cliente.
En la pantalla de login, **"Abrir un archivo local"** muestra un CSV o Excel sin conectarse a Google.
