# Rumbo

**Rumbo** es una web privada para dos personas (por ejemplo, una pareja) donde llevar en común:

- **Vuestros ahorros**: cuánto tenéis en total, cuánto está reservado para cada objetivo y cuánto queda disponible.
- **Vuestros objetivos**: la entrada de un piso, un viaje, la boda, un fondo de emergencia… con su meta, su desglose, su fecha deseada y su progreso.
- **Las tareas** que faltan para conseguir cada objetivo.
- **Vuestros planes**: un calendario compartido con cenas, viajes, cumpleaños…
- **Vuestros regalos**: la lista de deseos de cada uno, para reservar un regalo sin que la otra persona lo sepa.
- **Vuestros acuerdos**: contratos sencillos que firmáis los dos en la pantalla y que, una vez firmados, ya no se pueden cambiar.

No hay usuarios ni contraseñas. Se entra con un **enlace privado** que crearéis al empezar. Los dos usáis el mismo enlace y los cambios aparecen en el otro dispositivo en unos segundos.

La web son archivos estáticos (HTML, CSS y JavaScript) que se publican gratis con **GitHub Pages**. Los datos se guardan en una base de datos gratuita de **Supabase**. No hace falta servidor propio, ni instalar nada, ni saber programar.

---

## Puesta en marcha (unos 15 minutos, solo una vez)

### 1. Crea un proyecto gratuito en Supabase

1. Entra en [supabase.com](https://supabase.com) y crea una cuenta (puedes usar tu cuenta de GitHub).
2. Pulsa **New project**.
3. Ponle un nombre (por ejemplo, `rumbo`), escribe una contraseña para la base de datos (guárdala, aunque esta web no la necesita) y elige una región cercana (por ejemplo, *West EU*).
4. Elige el plan **Free** y pulsa **Create new project**. Tarda un par de minutos en estar listo.

### 2. Crea la base de datos (SQL Editor → pegar `supabase/schema.sql` → Run)

1. En el menú de la izquierda del proyecto, abre **SQL Editor**.
2. Abre el archivo `supabase/schema.sql` de este repositorio, selecciona **todo** su contenido y cópialo.
3. Pégalo en el SQL Editor y pulsa **Run**.
4. Debe terminar sin errores (verás «Success. No rows returned»). Si Supabase te pregunta si quieres ejecutar una consulta con operaciones «destructivas», confírmalo: el script se puede ejecutar varias veces y **no borra datos**.

> **Para actualizar a una versión nueva de la web:** ejecutad primero el `schema.sql` nuevo en el SQL Editor (este paso) y después subid los archivos nuevos (paso 6). Al revés, las secciones nuevas se verían vacías y no podrían guardar nada hasta que se ejecutara el SQL. El script no borra datos.

### 3. Copia la dirección del proyecto y la clave pública en `config.js`

1. En Supabase, abre **Project Settings** (el engranaje) → **API** (en algunas cuentas se llama **Data API** y **API Keys**). También lo tienes en el botón **Connect** de la parte superior.
2. Copia estos dos datos:
   - **Project URL**: algo como `https://abcdefghijklmnop.supabase.co`.
   - La clave **pública**: la que se llama **anon** / **anon public** (empieza por `eyJ…`) o **publishable** (empieza por `sb_publishable_…`). Cualquiera de las dos sirve.
3. Abre el archivo `config.js` de este repositorio y rellena los dos valores entre comillas:

   ```js
   window.RUMBO_CONFIG = {
     supabaseUrl: "https://abcdefghijklmnop.supabase.co",
     supabaseKey: "sb_publishable_xxxxxxxxxxxxxxxxxxxx"
   };
   ```

> **Muy importante:** usa **solo** la clave pública (*anon* o *publishable*). **Nunca** pongas en `config.js` la clave **service_role** ni la **secret** (`sb_secret_…`): dan acceso total a la base de datos y este archivo será público.

### 4. (Opcional) Código de configuración y número máximo de espacios

Como la web será pública, cualquiera que la encuentre podría crear un espacio en vuestra base de datos. Por defecto se permiten **3 espacios reales** como máximo (más que suficiente: normalmente usaréis uno). Si queréis más control:

- **Código de configuración**: si lo defines, la web pedirá ese código al pulsar «Crear nuestro espacio». La demostración no lo pide.
- **Máximo de espacios**: cambia el número de espacios reales permitidos.

En el **SQL Editor** de Supabase, ejecuta (cambiando los valores):

```sql
update rumbo.settings
   set setup_code = 'elige-aqui-vuestro-codigo',
       max_real_spaces = 3
 where id = 1;
```

Para quitar el código: `update rumbo.settings set setup_code = null where id = 1;`

### 5. Comprueba que Realtime está activo

La sincronización instantánea entre vuestros dispositivos usa **Supabase Realtime** (viene activado por defecto). Comprueba:

1. **No hace falta tocar Database → Replication** ni activar tablas para Realtime: la web solo usa mensajes **Broadcast**, que no necesitan replicación ni publicaciones.
2. En Supabase, abre **Realtime → Settings** (o **Project Settings → Realtime**) y deja **Allow public access** **activado** (es lo que viene por defecto). Si lo desactivas, solo se permiten canales privados y el indicador se quedará en «Reconectando…». La web usa canales públicos que solo transportan un número de versión, nunca datos.

Si Realtime no funcionara, la web sigue funcionando: comprueba si hay cambios cada 15 segundos y al volver a la pestaña (el indicador de la parte superior mostrará «Reconectando…»).

### 6. Sube los archivos a GitHub y activa GitHub Pages

1. Crea un repositorio nuevo en [github.com](https://github.com/new) (por ejemplo, `rumbo`). Puede ser **público** (no contiene ningún dato vuestro; ver «Seguridad» más abajo).
2. Sube **todos** los archivos y carpetas de este proyecto a la raíz del repositorio, incluido el archivo oculto `.nojekyll` y tu `config.js` ya rellenado. Desde la web de GitHub: **Add file → Upload files**, arrastra el contenido de la carpeta y pulsa **Commit changes**.
3. En el repositorio, ve a **Settings → Pages**.
4. En **Build and deployment → Source**, elige **Deploy from a branch**.
5. En **Branch**, elige **main** y la carpeta **/ (root)**. Pulsa **Save**.
6. Espera uno o dos minutos. Arriba de esa misma página aparecerá la dirección de vuestra web, del tipo `https://tu-usuario.github.io/rumbo/`.

### 7. Abre la web y cread vuestro espacio

1. Abre la dirección de GitHub Pages.
2. Pulsa **Crear nuestro espacio** (si configuraste un código en el paso 4, te lo pedirá).
3. Verás **vuestro enlace privado**, del tipo `https://tu-usuario.github.io/rumbo/#XXXXXXXX…`. **Guardadlo** (en favoritos, en vuestras notas o en un gestor de contraseñas): es la única forma de entrar.
4. Compártelo con tu pareja con **Copiar** o **Compartir** (por ejemplo, por un chat privado).
5. Pulsa **Entrar en nuestro espacio**.

> **Cualquier persona que tenga el enlace puede ver y editar vuestro espacio.** No lo publiquéis ni lo enviéis a nadie más.

Si solo queréis curiosear antes, pulsad **Ver una demostración**: crea un espacio con datos ficticios que se borra solo a las 24 horas.

### 8. Primeros pasos dentro

La barra de abajo lleva a **Resumen**, **Objetivos**, **Ahorros**, **Planes**, **Regalos** y **Contrato**. **Ajustes** se abre con el engranaje de arriba a la derecha.

1. En **Ajustes → Vosotros**, poned vuestros nombres. En **Ajustes → Apariencia** podéis elegir modo claro, oscuro o automático, y en **Ajustes → Este dispositivo**, quién lo usa (sirve para firmar como tú, reservar regalos para la otra persona y no ver las sorpresas que te preparan). Las dos cosas se eligen en cada dispositivo; quién lo usa, además, en cada espacio: lo que elijáis en una demostración no cuenta en el vuestro.
2. En **Ahorros**, pulsad **Registrar ahorros iniciales** y escribid cuánto tenéis ahorrado hoy en total.
3. En **Objetivos**, pulsad **Nuevo objetivo**: nombre, meta en euros, pestaña, para quién y prioridad (si tenéis elegida una pestaña, como «Vivienda», se propone esa). En «Más opciones» podéis añadir fecha deseada, notas, un desglose del presupuesto y los primeros pasos. Las pestañas se crean, ordenan y renombran en **Ajustes → Pestañas de objetivos**.
4. En cada objetivo, **Añadir aportación** permite:
   - **Aportación nueva** (la opción por defecto): dinero que ponéis ahora, por ejemplo de la nómina. Se suma a vuestros ahorros y queda reservado para el objetivo.
   - **Desde ahorros ya registrados**: reservar para este objetivo dinero que ya figuraba como disponible (sale de «Disponible»).
5. Añadid las **tareas** que faltan al final del detalle del objetivo («Añadir una tarea…» y Enter) y marcadlas al completarlas.
6. Cuando paguéis algo del objetivo, usad **Registrar pago** (en el menú «···» del bloque Dinero). Si el pago supera lo reservado, la web os ofrecerá cubrir la diferencia con el dinero disponible.

Nada se borra del historial: si os equivocáis en un movimiento, usad **Corregir** o **Anular** en la pestaña **Ahorros**. Si un cambio dejara algún saldo en negativo, la web no lo permitirá y os dirá qué movimiento ajustar.

**Planes.** Un calendario del mes que compartís. Pulsad **Nuevo plan**: título, fecha, hora o «Todo el día», lugar, categoría, para quién y si se repite. Tocad un día para ver sus planes; debajo aparecen los próximos. Desde el detalle de un plan podéis editarlo, abrir el lugar en Mapas o añadirlo a vuestro calendario (archivo `.ics`).

**Regalos.** Cada uno tiene su lista de deseos (con talla, color, precio aproximado, enlace y prioridad) y una ficha de **Tallas y gustos**. Si el dispositivo sabe quién lo usa, **Regalos** abre la lista de la otra persona: pulsad **Lo regalo yo** para reservar un regalo sin que se entere. En **Mi lista** añadís lo que os gustaría y marcáis **Ya me lo han regalado** cuando llegue.

- La protección de las sorpresas depende de **Ajustes → Este dispositivo**: es una comodidad, no una barrera de seguridad. Las reservas viajan a los dos dispositivos con el resto de datos, y quien tenga el enlace puede cambiar «Este dispositivo» y verlas.
- Si en un dispositivo no se ha indicado quién lo usa, las reservas no se muestran y la web pregunta quién eres antes de dejar reservar.

**Contrato.** Acuerdos por escrito entre los dos (gastos compartidos, tareas de casa, convivencia, una mascota…), a partir de una plantilla o en blanco.

1. Pulsad **Nuevo contrato**, elegid una plantilla y completad el borrador: título, lugar, fechas, exposición y cláusulas. Rellenad los huecos entre corchetes (`[importe]`, `[día]`…): la web os recuerda los que falten.
2. Cada uno firma con el dedo, el ratón o un lápiz (**Firmar como …**). Mientras falte la otra firma, se puede retirar la propia.
3. **Cuando los dos han firmado, el contrato ya no se puede editar ni borrar.** Solo se puede **rescindir de mutuo acuerdo**, con la firma de los dos, y sigue visible con todas las firmas. Se puede imprimir o guardar en PDF.

Rumbo deja constancia del texto, de quién lo firmó y cuándo. Es un documento privado entre vosotros: no verifica identidades ni sustituye el asesoramiento de un profesional ni un documento ante notario.

### 9. Regenerar el enlace (si se ha compartido por error)

En **Ajustes → Enlace del espacio → Regenerar enlace**:

- Se crea un enlace nuevo y el anterior **deja de funcionar inmediatamente en todos los dispositivos** (incluidas las copias guardadas).
- El dispositivo desde el que regeneras pasa a usar el enlace nuevo automáticamente. Copiadlo y compartidlo de nuevo con tu pareja; en su dispositivo verá «Este enlace ya no es válido» hasta que abra el nuevo.

---

## Seguridad: cómo funciona y por qué el repositorio puede ser público

- **La clave pública de Supabase es pública por diseño.** Está pensada para ir dentro de webs y apps. Por sí sola no permite leer ni escribir vuestros datos.
- **Los datos no son accesibles directamente.** Se guardan en un esquema privado de la base de datos (`rumbo`) que Supabase no expone. Las tablas no tienen permisos para el público y además tienen la seguridad por filas activada sin ninguna regla, por si acaso.
- **Solo se accede a través de unas pocas funciones que exigen el secreto del enlace** (`rumbo_create_space`, `rumbo_get_state`, `rumbo_get_rev` y `rumbo_mutate`). Cada función comprueba el secreto y solo trabaja con los datos de ese espacio.
- **El secreto del enlace** es un valor aleatorio de 256 bits generado en vuestro navegador. Va en la parte de la dirección que está detrás de `#`, que los navegadores **nunca envían** a GitHub ni a ningún servidor al cargar la página. La web solo lo envía a Supabase dentro de las peticiones (nunca en la dirección). En la base de datos solo se guarda su huella (SHA-256), nunca el secreto en sí. La web no lo escribe en la consola. Si el dispositivo recuerda vuestro espacio (para abrirlo directamente, también desde la pantalla de inicio), el enlace se guarda en el almacenamiento de ese navegador; se olvida en **Ajustes → Este dispositivo → Olvidar en este dispositivo**. Las demostraciones no se recuerdan.
- **Al imprimir** (o guardar en PDF), la web quita el enlace de la dirección mientras dura la impresión, para que no salga en la cabecera o el pie que añaden los navegadores. Aun así, revisad lo que compartáis.
- **El repositorio no contiene ningún dato vuestro**: solo el código de la web y la clave pública. Por eso puede ser público.
- La web no usa analítica, cookies ni recursos de terceros más allá de la librería oficial de Supabase (servida por cdn.jsdelivr.net con versión fija). Pide a los buscadores que no la indexen (`robots.txt` y etiquetas `noindex`).
- Lo que sí debéis cuidar: **quien tenga el enlace tiene acceso completo**. Si sospecháis que alguien lo tiene, regeneradlo (paso 9).
- **«Este dispositivo» no protege nada:** solo decide qué se muestra en cada dispositivo (por ejemplo, ocultar las reservas de regalos que os preparan). Cualquiera con el enlace puede cambiarlo.

## Limitaciones

- **El plan gratuito de Supabase pausa los proyectos tras 1 semana sin actividad.** Si un día la web dice que no puede conectar con la base de datos:
  1. Entra en [supabase.com](https://supabase.com), abre tu proyecto y pulsa **Restore project** (o «Resume»).
  2. Espera unos minutos a que arranque y recarga la web. Vuestros datos siguen ahí.
  Usar la web al menos una vez por semana evita la pausa.
- Si GitHub o Supabase no están disponibles (o no hay conexión), la web no puede mostrar ni guardar datos en ese momento. Cuando un guardado falla por la conexión, la web ofrece **Reintentar** sin riesgo de duplicarlo.
- Los cálculos son orientativos (no incluyen intereses ni inflación). La web no se conecta a vuestro banco: los movimientos se registran a mano.
- Si la web estaba abierta (por ejemplo, desde la pantalla de inicio del móvil) cuando subisteis una versión nueva, puede que Planes, Regalos o Contrato pidan **recargar la página** para abrirse.

## Probarla en tu ordenador (opcional)

No es necesario para usarla, pero si quieres probarla antes de subirla:

- Los navegadores no permiten abrir esta web con doble clic (`file://`); hace falta servir la carpeta con **cualquier servidor estático**. Por ejemplo, si tienes Python instalado, desde la carpeta del proyecto: `python3 -m http.server 8000` y abre `http://localhost:8000/`. (Python solo se usa para probar en local; la web publicada no lo necesita.)
- **Sin Supabase:** abre `http://localhost:8000/tests/app-local.html`. Es la web completa funcionando contra una base de datos Postgres que corre dentro del propio navegador (PGlite), ejecutando el mismo `supabase/schema.sql`. Los datos se quedan solo en ese navegador y una franja indica que es el modo de pruebas. Puedes abrirla en dos pestañas para ver la sincronización. Con `?db=<nombre>` (por ejemplo `tests/app-local.html?db=regalos`) usa otra base de datos local, con su propio espacio recordado: así se puede probar en varias pestañas a la vez sin mezclar datos.
- `tests/format-tests.html` comprueba los formatos de importes, porcentajes y fechas.
- `tests/sql-tests.html` ejecuta las pruebas de la base de datos (libro de movimientos, permisos, conflictos, planes, regalos, contratos…) en PGlite, también la actualización desde la versión publicada (`tests/fixtures/schema-v1.sql`).
- `tests/planner-tests.html`, `tests/gifts-tests.html` y `tests/contracts-tests.html` comprueban la lógica de Planes, Regalos y Contrato (fechas y repeticiones, protección de sorpresas, plantillas, firmas…).
- `tests/shared-tests.html` comprueba piezas comunes: quién usa cada dispositivo (por espacio), los avisos con hojas abiertas y el contraste de algunos colores.
- `tests/forms-conflict-tests.html` comprueba que, si los dos editáis a la vez lo mismo (un objetivo, una tarea, un regalo o las tallas y gustos), volver a guardar no deshace lo que cambió el otro.

## Estructura del proyecto

```
index.html              Página de la web
styles.css              Estilos comunes (colores de los temas claro y oscuro, barra, Ajustes…)
styles/                 Estilos de cada sección: planner.css (Planes), gifts.css (Regalos),
                        contracts.css (Contrato)
config.js               Dirección y clave pública de Supabase (rellénalo tú)
manifest.webmanifest    Datos para añadir la web a la pantalla de inicio
icon.svg                Icono
robots.txt, .nojekyll   No indexar / servir los archivos tal cual en GitHub Pages
js/                     Código de la aplicación (sin compilación)
  app.js                Arranque, sesión, estado, ruteo y renderizado
  router.js             Rutas dentro de la dirección (#<enlace>/objetivos, /planes, /regalos…)
  theme-boot.js         Aplica el tema elegido (claro, oscuro o automático) antes de pintar
  theme.js              Preferencia de tema de cada dispositivo
  api.js                Llamadas a Supabase (funciones RPC) y gestión de errores
  sync.js               Sincronización en tiempo real y sondeo de respaldo
  me.js                 «¿Quién usa este dispositivo?» (de cada dispositivo y cada espacio)
  ui.js, icons.js       Piezas de interfaz e iconos
  format.js, labels.js  Importes, fechas y textos (nombres, meses, días de la semana…)
  planner-utils.js      Cálculos de Planes (calendario, repeticiones, próximos planes)
  gifts-utils.js        Lógica de Regalos (listas, reservas y protección de sorpresas)
  contracts-utils.js    Lógica de Contrato (texto del documento, huella, firmas)
  contract-templates.js Plantillas de contrato
  signature-pad.js      Recuadro para firmar con el dedo, el ratón o un lápiz
  views/, forms/        Pantallas y formularios. Planes (planner.js), Regalos (gifts.js) y
                        Contratos (contracts.js, contract.js) se cargan al abrirlos: si una
                        sección falla, el resto de la web sigue funcionando
  backend-pglite.js     Base de datos local para tests/app-local.html (no se usa en la web publicada)
supabase/schema.sql     Base de datos: se pega en el SQL Editor de Supabase (y otra vez con cada versión nueva)
tests/                  Páginas de prueba (no hacen falta para usar la web)
  fixtures/schema-v1.sql  La base de datos de la primera versión publicada, para probar la actualización
```
