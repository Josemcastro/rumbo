// Plantillas de contrato para «Nuevo contrato». Cada una rellena un título, los antecedentes
// («Exponen», un párrafo por elemento; el documento los numera I, II, III…) y unas cláusulas
// [título, texto] que la pareja puede editar antes de firmar.
// - {A} y {B} se sustituyen por los nombres de las dos personas al crear el borrador.
// - Lo que va entre corchetes («[importe]») es un hueco por completar: la app lo recuerda
//   antes de firmar.
// - La vigencia (entrada en vigor y duración) no va en las cláusulas: la genera el documento a
//   partir de las fechas del borrador.
// - Las plantillas solo siembran borradores nuevos: cambiarlas no afecta a contratos ya creados.
// tests/contracts-tests.js comprueba que todas cumplen los límites del servidor (checkTemplate).

export const TEMPLATES = Object.freeze([
  {
    key: 'custom',
    label: 'Acuerdo en blanco',
    icon: 'document',
    description: 'Una estructura mínima para escribir vuestras propias cláusulas.',
    title: 'Acuerdo entre nosotros',
    intro: [
      'Que ambas partes desean dejar constancia por escrito del acuerdo que han alcanzado libremente y de buena fe.',
    ],
    clauses: [
      ['Objeto', 'El presente acuerdo tiene por objeto [describid aquí qué acordáis].'],
      ['Compromisos', '[Escribid aquí lo que se compromete a hacer cada una de las partes.]'],
      ['Modificación', 'Cualquier modificación de este acuerdo deberá hacerse por escrito y contar con la conformidad de ambas partes.'],
    ],
  },
  {
    key: 'expenses',
    label: 'Gastos compartidos',
    icon: 'wallet',
    description: 'Cuenta común, aportaciones de cada uno y gastos personales y extraordinarios.',
    title: 'Acuerdo de gastos compartidos',
    intro: [
      'Que ambas partes comparten domicilio y, con él, los gastos ordinarios del hogar.',
      'Que desean organizar dichos gastos de forma justa, clara y transparente, con el fin de evitar malentendidos.',
    ],
    clauses: [
      ['Objeto', 'El presente acuerdo regula el reparto de los gastos comunes del hogar: vivienda (alquiler), suministros (luz, agua, gas e internet), comunidad, seguro del hogar, alimentación y productos de limpieza.'],
      ['Cuenta común', 'Las partes mantendrán una cuenta bancaria común destinada exclusivamente al pago de los gastos comunes. Cada parte ingresará en ella [importe] euros durante los cinco primeros días de cada mes.'],
      ['Pago de los gastos comunes', 'Todos los gastos comunes se pagarán desde la cuenta común. Si una de las partes adelanta un gasto común con dinero propio, se le reintegrará desde la cuenta común en un plazo máximo de [número] días.'],
      ['Gastos personales', 'Los gastos personales de cada parte, como ropa, ocio individual, transporte propio o regalos a terceros, correrán exclusivamente a su cargo y no se pagarán con la cuenta común.'],
      ['Gastos extraordinarios', 'Todo gasto común no habitual superior a [importe] euros requerirá el acuerdo previo de ambas partes, salvo urgencia justificada.'],
      ['Transparencia y saldo insuficiente', 'Ambas partes podrán consultar en todo momento los movimientos de la cuenta común. Si en algún mes el saldo no fuera suficiente, cada parte aportará la mitad de la diferencia.'],
      ['Vivienda de una de las partes', 'Si la vivienda pertenece solo a una de las partes, la hipoteca y los demás gastos propios de la propiedad, como el IBI, no serán gastos comunes y correrán a cargo de la parte titular. La otra parte aportará [importe] euros al mes por el uso de la vivienda. Si contribuyera al pago de la hipoteca, la parte titular le reintegrará esas aportaciones si termina la convivencia. [Si no es vuestro caso, eliminad esta cláusula.]'],
      ['Revisión', 'Las partes revisarán este acuerdo cada [número] meses o cuando cambie de forma relevante la situación económica de cualquiera de ellas.'],
      ['Fin de la convivencia', 'Si la convivencia terminara, se pagarán primero los gastos comunes pendientes y el saldo restante de la cuenta común se repartirá en proporción a lo aportado por cada parte.'],
    ],
  },
  {
    key: 'chores',
    label: 'Tareas del hogar',
    icon: 'home',
    description: 'Un reparto equilibrado de la limpieza, la cocina, la compra y la ropa.',
    title: 'Acuerdo de reparto de las tareas del hogar',
    intro: [
      'Que ambas partes conviven en el mismo domicilio y comparten la responsabilidad de su cuidado y mantenimiento.',
      'Que desean repartir las tareas domésticas de forma equilibrada, teniendo en cuenta los horarios y las preferencias de cada una.',
    ],
    clauses: [
      ['Corresponsabilidad', 'Las tareas del hogar son responsabilidad de ambas partes por igual. El reparto que sigue busca un equilibrio razonable de tiempo y esfuerzo, no una división exacta.'],
      ['Tareas diarias', 'La parte que cocine quedará exenta de fregar, tarea que corresponderá a la otra. La cocina quedará recogida y los platos limpios cada noche, y cada parte mantendrá ordenadas sus cosas en las zonas comunes.'],
      ['Limpieza semanal', 'La limpieza general se hará los [día de la semana]. {A} se encargará de [tareas] y {B}, de [tareas]. Cada mes podrán intercambiarse los turnos.'],
      ['Compra y comidas', 'La compra semanal se hará [entre los dos o por turnos], a partir de una lista compartida que cualquiera de las partes podrá completar durante la semana. Las comidas de la semana se planificarán de forma conjunta.'],
      ['Ropa', 'Cada parte se ocupará de su propia ropa. La ropa de casa, como sábanas y toallas, se lavará por turnos cada [frecuencia].'],
      ['Intercambios y ausencias', 'Las partes podrán intercambiarse tareas cuando lo necesiten, avisándose con antelación. Si una de ellas está enferma o tiene una carga de trabajo excepcional, la otra asumirá temporalmente sus tareas.'],
      ['Revisión', 'El reparto se revisará cada [número] meses o cuando una de las partes lo pida, para adaptarlo a los cambios de horarios o de circunstancias.'],
    ],
  },
  {
    key: 'cohabitation',
    label: 'Convivencia',
    icon: 'users',
    description: 'Normas básicas para vivir juntos: espacios, visitas, descanso y bienes.',
    title: 'Acuerdo de convivencia',
    intro: [
      'Que ambas partes han decidido compartir domicilio en [dirección de la vivienda].',
      'Que desean establecer unas normas básicas de convivencia que favorezcan el respeto, la comunicación y el bienestar de ambas.',
    ],
    clauses: [
      ['Vivienda', 'Las partes conviven en la vivienda indicada, que ocupan en régimen de [alquiler o propiedad]. El contrato de alquiler o la escritura figura a nombre de [nombre o nombres].'],
      ['Espacio y tiempo personal', 'Cada parte tiene derecho a disponer de tiempo y espacio propios. Ambas respetarán la intimidad de la otra y sus objetos personales.'],
      ['Visitas', 'Las visitas de familiares y amistades se comunicarán a la otra parte con antelación. Las estancias de más de [número] noches requerirán el acuerdo de ambas partes.'],
      ['Descanso', 'Entre las [hora] y las [hora] se mantendrá en casa un ambiente tranquilo que permita el descanso de ambas partes.'],
      ['Comunicación y desacuerdos', 'Las partes se comprometen a hablar de los problemas con calma y en el momento oportuno, a escucharse sin interrupciones y a buscar soluciones de mutuo acuerdo.'],
      ['Bienes', 'Los bienes que cada parte aportó a la vivienda siguen siendo de su propiedad. Los que se compren en común pertenecerán a ambas partes por mitades, salvo que se acuerde otra cosa por escrito.'],
      ['Fin de la convivencia', 'Si alguna de las partes decide poner fin a la convivencia, lo comunicará a la otra con una antelación mínima de [número] días, salvo causa grave, y ambas colaborarán para organizar la salida de la vivienda y el reparto de los bienes comunes.'],
    ],
  },
  {
    key: 'savings',
    label: 'Ahorro en común',
    icon: 'piggy',
    description: 'Una meta compartida, cuánto aporta cada uno y qué pasa con el dinero.',
    title: 'Acuerdo de ahorro en común',
    intro: [
      'Que ambas partes desean ahorrar de forma conjunta para alcanzar objetivos comunes.',
      'Que quieren fijar por escrito cuánto aportará cada una, cómo se gestionará el dinero ahorrado y qué ocurrirá con él en cada caso.',
    ],
    clauses: [
      ['Objetivo del ahorro', 'Las partes ahorrarán para [objetivo], con una meta de [importe] euros que esperan alcanzar antes del [fecha].'],
      ['Aportaciones', 'Cada parte aportará [importe] euros al mes, que ingresará en la cuenta o el fondo de ahorro común durante los [número] primeros días de cada mes.'],
      ['Gestión del dinero ahorrado', 'El dinero ahorrado se mantendrá en [cuenta o producto de ahorro] y se destinará al objetivo acordado. Ninguna de las partes podrá disponer de él ni destinarlo a otro fin sin el consentimiento expreso de la otra.'],
      ['Aportaciones extraordinarias', 'Cualquiera de las partes podrá hacer aportaciones extraordinarias, que se anotarán para saber en todo momento cuánto ha aportado cada una.'],
      ['Imprevistos', 'Si una de las partes no pudiera aportar durante un tiempo por una causa justificada, lo comunicará a la otra y ambas acordarán cómo ajustar las aportaciones.'],
      ['Separación', 'Si las partes dejaran de ser pareja antes de destinar el dinero al objetivo, el dinero ahorrado se repartirá en proporción a lo que haya aportado cada una.'],
    ],
  },
  {
    key: 'pets',
    label: 'Mascota',
    icon: 'heart',
    description: 'Cuidados, gastos y con quién vive vuestra mascota si cambian las cosas.',
    title: 'Acuerdo sobre el cuidado de nuestra mascota',
    intro: [
      'Que ambas partes conviven con [nombre de la mascota], [especie y raza], a quien quieren cuidar de forma responsable.',
      'Que desean acordar cómo se reparten sus cuidados y sus gastos, y qué ocurrirá con ella si la convivencia terminara.',
    ],
    clauses: [
      ['Titularidad', 'La mascota figura a nombre de [nombre de la persona titular] en el microchip y en el registro correspondiente. A efectos de este acuerdo, ambas partes son responsables de su cuidado y bienestar.'],
      ['Cuidados diarios', 'Los paseos, la comida y la limpieza se repartirán de la siguiente forma: [reparto de los cuidados]. Si una de las partes no puede encargarse un día, avisará a la otra con antelación.'],
      ['Gastos', 'Los gastos de alimentación, veterinario, vacunas, seguro y accesorios se pagarán [a partes iguales o desde la cuenta común].'],
      ['Salud', 'Las decisiones veterinarias importantes, como operaciones o tratamientos largos, se tomarán de común acuerdo, salvo urgencia.'],
      ['Vacaciones y ausencias', 'Durante las vacaciones o las ausencias, las partes acordarán con antelación quién cuidará de la mascota o dónde se quedará.'],
      ['Si la convivencia termina', 'Si las partes dejaran de convivir, acordarán con quién vivirá la mascota atendiendo ante todo a su bienestar. Salvo que acuerden otra cosa, vivirá con [nombre] y la otra parte podrá [régimen de visitas o estancias].'],
    ],
  },
  {
    key: 'loan',
    label: 'Préstamo entre los dos',
    icon: 'card',
    description: 'Deja constancia de un préstamo entre vosotros y de cómo se devuelve.',
    title: 'Reconocimiento de préstamo',
    intro: [
      'Que [nombre de quien presta] (en adelante, «la parte prestamista») ha entregado a [nombre de quien recibe el dinero] (en adelante, «la parte prestataria») la cantidad de [importe] euros mediante [transferencia bancaria o efectivo] el día [fecha].',
      'Que ambas partes desean dejar constancia de este préstamo y de las condiciones de su devolución.',
    ],
    clauses: [
      ['Reconocimiento de la deuda', 'La parte prestataria reconoce haber recibido de la parte prestamista la cantidad indicada en concepto de préstamo y se obliga a devolverla en los términos de este acuerdo.'],
      ['Devolución', 'La parte prestataria devolverá el préstamo en [número] pagos mensuales de [importe] euros, mediante transferencia a la cuenta que indique la parte prestamista, el día [día] de cada mes, a partir de [mes y año].'],
      ['Intereses', 'El préstamo no devenga intereses.'],
      ['Devolución anticipada', 'La parte prestataria podrá devolver por anticipado, en todo o en parte, la cantidad pendiente, sin ningún coste.'],
      ['Dificultades de pago', 'Si la parte prestataria no pudiera atender algún pago, lo comunicará a la parte prestamista lo antes posible y ambas acordarán un nuevo calendario de devolución.'],
      ['Ruptura de la pareja', 'Si las partes dejaran de ser pareja, la cantidad pendiente seguirá debiéndose en las mismas condiciones, salvo que acuerden otra cosa por escrito.'],
      ['Justificantes', 'Los pagos se harán preferentemente por transferencia, para que quede constancia de ellos. Cuando el préstamo esté devuelto por completo, la parte prestamista lo confirmará por escrito.'],
      ['Presentación ante Hacienda', 'Las partes presentarán este documento ante la Hacienda autonómica (modelo 600, como operación exenta) dentro del plazo establecido, para acreditar el préstamo y que no se considere una donación.'],
    ],
  },
  {
    key: 'joint_purchase',
    label: 'Compra en común',
    icon: 'bag',
    description: 'Lo que aporta cada uno a una compra importante y qué pasa con ella.',
    title: 'Acuerdo de compra en común',
    intro: [
      'Que ambas partes han adquirido conjuntamente [descripción del bien: coche, mueble, electrodoméstico…] por un precio total de [importe] euros.',
      'Que desean dejar constancia de lo que ha aportado cada una y de lo que sucederá con el bien en el futuro.',
    ],
    clauses: [
      ['Aportaciones y propiedad', '{A} ha aportado [importe] euros y {B}, [importe] euros. En consecuencia, el bien pertenece a ambas partes en proporción a lo aportado: un [porcentaje] % y un [porcentaje] %, respectivamente.'],
      ['Uso', 'Ambas partes podrán usar el bien de forma razonable. [Indicad aquí si hay normas de uso, por ejemplo quién lo usa cada día.]'],
      ['Gastos de mantenimiento', 'Los gastos de mantenimiento, reparación, seguro e impuestos del bien se pagarán en la misma proporción que la propiedad, salvo que se acuerde otra cosa.'],
      ['Venta', 'El bien solo podrá venderse con el consentimiento de ambas partes. El dinero obtenido se repartirá en proporción a la propiedad de cada una.'],
      ['Separación', 'Si las partes dejaran de ser pareja, cualquiera de ellas podrá quedarse con el bien pagando a la otra su parte según su valor de mercado en ese momento. Si ninguna quiere quedárselo, o si ambas quisieran quedárselo y no llegaran a un acuerdo, se venderá y el importe obtenido se repartirá en proporción a la propiedad de cada una.'],
    ],
  },
]);

/** Plantilla por su clave (null si no existe, p. ej. un contrato con una clave antigua). */
export function templateByKey(key) {
  return TEMPLATES.find((t) => t.key === key) || null;
}
