import type { TranslationDict } from "./ko";

export const es: TranslationDict = {
  meta: {
    title: "CourtLab — Análisis de vídeo y pista 2D de baloncesto",
    description:
      "Sube clips de baloncesto para revisar el vídeo sincronizado, el seguimiento en pista 2D, las métricas de espacio y notas de entrenador.",
    ogTitle: "CourtLab — Análisis de vídeo y pista 2D de baloncesto",
    ogDescription:
      "Revisa vídeo sincronizado, espacios en pista 2D, comparaciones What-if y notas por instante en una sola pantalla.",
  },
  app: {
    checkingSession: "Comprobando sesión…",
  },
  header: {
    navLabel: "Navegación principal",
    homeAria: "Ir al inicio de CourtLab",
    jobs: "Trabajos",
    toDark: "Cambiar a modo oscuro",
    toLight: "Cambiar a modo claro",
    darkMode: "Modo oscuro",
    lightMode: "Modo claro",
    login: "Entrar",
    logout: "Cerrar sesión",
    language: "Elegir idioma",
    gameMode: "Modo juego",
    detailedAnalysis: "Análisis detallado",
  },
  mode: {
    actual: "Jugada de referencia",
    pass: "Si pasa",
    drive: "Si penetra",
    shot: "Si tira",
  },
  action: {
    pass: "Pase",
    drive: "Penetración",
    shot: "Tiro",
  },
  space: {
    open: "Abierto",
    moderate: "Medio",
    tight: "Cerrado",
  },
  jobState: {
    queued: "En cola",
    processing: "Analizando",
    ready: "Listo",
    review_required: "Por revisar",
    failed: "Error",
  },
  issue: {
    missing_players: {
      label: "Jugadores ocultos",
      detail:
        "Algunos jugadores quedaron tapados o sin detectar; no se calcularon métricas de espacio.",
    },
    unstable_tracks: {
      label: "Seguimiento inestable",
      detail:
        "Las posiciones o dorsales pueden variar; verifícalo junto con el vídeo original.",
    },
    uncalibrated: {
      label: "Calibración pendiente",
      detail:
        "El ángulo de cámara o las líneas de pista no están bien ajustados; las distancias pueden diferir.",
    },
    quality_unreviewed: {
      label: "Calidad sin revisar",
      detail: "Aún no se ha revisado la calidad del resultado automático.",
    },
  },
  source: {
    nba_sportvu_demo: {
      label: "Datos reales NBA SportVU",
      caveat:
        "Las posiciones de jugadores y balón son coordenadas reales de SportVU. El vídeo es una vista previa generada a partir de ellas, no señal de retransmisión.",
    },
    user_video: {
      label: "Análisis propio · WM-09",
      caveat:
        "Resultado automático. Puede haber jugadores ocultos o cambios de ID; contrástalo con el vídeo original.",
    },
    synthetic: {
      label: "Muestra sintética",
      caveat: "Datos sintéticos para comprobar funciones; no es un partido real.",
    },
    open_dataset_demo: {
      label: "Demo de datos abiertos",
      caveat: "Demo creada con un conjunto de datos público. Contrasta con la fuente original.",
    },
    fictional_curated_demo: {
      label: "Escenario ficticio · Ejemplo por reglas",
      caveat: "Los equipos, jugadores y movimientos son inventados. No es un partido real.",
    },
  },
  ball: {
    verified: "Posición del balón visible",
    unverified_hidden: "No adoptado en WM-09 · Oculto",
    not_available: "Sin datos del balón",
  },
  compare: {
    sourceBadge: {
      validated_model: "Modelo validado",
      rule_based_rollout: "Simulación por reglas",
    },
    title: "¿A qué distancia queda la defensa 1 s después?",
    from: (time: string): string => `Desde ${time}`,
    plusOneSec: "(+1.0 s)",
    groupAria: "Comparar resultados 1 s después",
    widest: "Más espacio",
    mostOpen: (player: string, dist: string): string => `Más libre: ${player} · ${dist}`,
    receiver: (name: string): string => `Receptor: ${name}`,
    realAlso: (actionLabel: string): string =>
      `La jugada de referencia también fue ${actionLabel.toLowerCase()} · ruta calculada`,
    disclaimer:
      "Compara el espacio según la distancia defensiva. No es una probabilidad de anotar ni la «respuesta correcta». Distancia media al defensor más cercano de los 5 atacantes: Abierto ≥ 2.7 m · Medio 2.0–2.7 m · Cerrado < 2.0 m. (Las rutas What-if son escenarios experimentales.)",
    deltaNone: "Sin jugada de referencia para comparar",
    deltaActual: (signedM: string): string => `${signedM} m vs. inicio`,
    deltaSimilar: "Similar a la referencia",
    deltaMore: (m: string): string => `+${m} m vs. referencia`,
    deltaLess: (m: string): string => `${m} m menos que la referencia`,
    headlineNone: "No hay datos para comparar 1 s después.",
    quoteName: (name: string): string => `«${name}»`,
    joinNames: (names: string[]): string => names.join(", "),
    headlineLead: (n: number, names: string, mean: string, st: string): string =>
      `De ${n} opciones, la defensa queda más lejos 1 s después en ${names} (media ${mean} · ${st}).`,
    headlineSimilar: (real: string, st: string): string =>
      `Es similar a la jugada de referencia (${real} · ${st}).`,
    headlineMore: (real: string, st: string, gap: string): string =>
      `Son ${gap} m más que en la jugada de referencia (${real} · ${st}).`,
  },
  question: {
    pass: (actor: string, receiver: string): string =>
      `¿Y si ${actor} hubiera pasado a ${receiver}?`,
    /** The receiver is not known. */
    passUnknown: (actor: string): string => `¿Y si ${actor} hubiera pasado el balón?`,
    drive: (actor: string): string => `¿Y si ${actor} hubiera penetrado?`,
    shot: (actor: string): string => `¿Y si ${actor} hubiera tirado?`,
    demo: {
      "curated-pick-and-roll": "¿Y si Solvane hubiera pasado en vez de penetrar?",
      "curated-weakside-kickout": "¿Y si Novarin hubiera penetrado en vez de pasar al ala opuesta?",
      "curated-transition-split": "¿Y si Vexley hubiera pasado en vez de lanzar el triple tras bote?",
      "nba-2015-xmas-cle-gsw": "¿Y si LeBron hubiera pasado en vez de penetrar?",
      "nba-2016-gsw-cle":
        "¿Y si los Warriors hubieran penetrado en vez de pasar a Barnes?",
      "nba-2015-xmas-sas-hou":
        "¿Y si los Spurs hubieran penetrado en vez de pasar a Green en el lado débil?",
      "nba-2015-xmas-lac-lal": "¿Y si Kobe hubiera tirado en vez de pasar a Nance?",
    },
  },
  landing: {
    demoTabsAria: "Elegir partido de demostración",
    demoTitle: "Demos tácticas seleccionadas",
    loginAsideAria: "Iniciar sesión",
    loadError: "No se pudo cargar la demo.",
    retry: "Reintentar",
    emptyDemos: "No hay demos disponibles en este momento.",
    notFoundTitle: "Demo no encontrada.",
    notFoundDesc: "Elige otro partido arriba.",
    loadingDemo: "Cargando demo…",
    openedAnnouncement: (matchup: string): string => `Demo ${matchup} abierta.`,
    watchFromStart: "Ver desde el inicio (0:00.0)",
    compareHere: "Comparar este instante",
    toRecommended: "Ir al momento clave",
  },
  game: {
    title: "What-if: juego de decisiones de baloncesto",
    subtitle: "Mira la jugada, detente en el momento clave y elige pase, penetración o tiro para comparar las dos pistas al instante.",
    progress: (done: number, total: number): string =>
      `${done} / ${total} completadas`,
    play: "Jugar",
    playedBadge: "Completada",
    sceneContext: {
      "curated-pick-and-roll": {
        badge: "Bloqueo directo",
        title: "Bloqueo directo alto",
        situation: "Justo tras recibir el bloqueo en la cabecera, hay que elegir antes de que llegue la defensa",
      },
      "curated-weakside-kickout": {
        badge: "Pintura",
        title: "Defensa cerrada en pintura",
        situation: "Penetrando hacia la pintura mientras se cierra la defensa: decide la siguiente jugada",
      },
      "curated-transition-split": {
        badge: "Ataque rápido",
        title: "Contraataque secundario",
        situation: "Llegas a la cabecera antes de que la defensa se coloque. Decide rápido",
      },
    },
    watchStatus: "Reproduciendo la escena… Se detendrá sola en el momento de decidir",
    watchReplaying: "Repitiendo la preparación…",
    ballHandler: (name: string): string =>
      `Con balón · ${name}`,
    decisionPrompt: "¿Qué harías tú?",
    decisionHint: "También puedes tocar el número de un compañero en la pista para elegir a quién pasar.",
    replaySetup: "Repetir la preparación",
    backToScenes: "Lista de escenas",
    action: {
      pass: "Pase",
      drive: "Penetración",
      shot: "Tiro",
    },
    passTargetLabel: "Elige a quién pasar",
    choosePass: (name: string): string =>
      `Pasar a ${name}`,
    leftCourtTitle: "Jugada de referencia",
    rightCourtTitle: "Tu jugada",
    rightCourtWithAction: (actionLabel: string): string =>
      `Tu jugada · ${actionLabel}`,
    rightCourtPassTo: (receiverName: string): string =>
      `Tu jugada · Pase a ${receiverName}`,
    referenceLabelFictional: "Jugada de referencia (ejemplo ficticio)",
    referenceLabelObserved: "Jugada de referencia (datos observados)",
    alternativeLabelRule: "Jugada hipotética (por reglas)",
    alternativeLabelModel: "Jugada hipotética (modelo validado)",
    replayBoth: "Repetir ambas",
    switchChoiceLabel: "Comparar otra opción",
    tryAnother: "Probar otra opción",
    nextScene: "Siguiente escena",
    viewDetailedAnalysis: "Ver análisis detallado",
    allScenesDoneTitle: "Has jugado todas las escenas",
    allScenesDoneDesc: "Vuelve a comparar otras opciones o explora las métricas de la pista en el análisis detallado.",
    playAgain: "Jugar desde el principio",
    explainTitle: "Observaciones clave",
    explainFootnote: "No afirma una probabilidad de éxito ni una respuesta correcta. Solo muestra posiciones y distancias presentes en los datos.",
    noBallPathNote: "No hay datos de la trayectoria del balón para esta opción; solo se muestra el movimiento de los jugadores.",
    shotZone: {
      paint: "Pintura",
      midrange: "Media distancia",
      corner_three: "Triple desde la esquina",
      wing_three: "Triple desde el ala",
      top_three: "Triple frontal",
    },
    obsPassReceiverGap: (name: string, afterM: string, deltaText: string): string =>
      `Un segundo después, el defensor más cercano está a ${afterM} de ${name} (${deltaText}).`,
    obsPassLane: (clearanceM: string): string =>
      `En el momento de decidir, el defensor más cercano está a ${clearanceM} de la línea de pase.`,
    obsDriveHandlerGap: (name: string, afterM: string, deltaText: string): string =>
      `Tras un segundo de penetración, el defensor más cercano está a ${afterM} de ${name} (${deltaText}).`,
    obsDriveSpace: (spaceM: string | null, rimGainM: string | null): string => {
      const space =
        spaceM === null
          ? "Hay pocos defensores por delante de la penetración y queda espacio libre hacia el aro."
          : `En el momento de decidir, el defensor más cercano está a ${spaceM} de la línea de penetración al aro.`;
      return rimGainM === null ? space : `${space} En un segundo, el jugador se acerca ${rimGainM} al aro.`;
    },
    obsShotContest: (name: string, beforeM: string, afterM: string): string =>
      `El defensor más cercano está a ${beforeM} de ${name} en el momento de decidir y a ${afterM} un segundo después.`,
    obsShotLocation: (zone: string, rimDistM: string): string =>
      `Posición de tiro: ${zone}, a ${rimDistM} del aro.`,
    obsRefComparison: (refM: string): string =>
      `Distancia un segundo después en la jugada de referencia: ${refM}`,
    obsDeltaWider: (m: string): string =>
      `+${m} respecto al inicio`,
    obsDeltaTighter: (m: string): string =>
      `-${m} respecto al inicio`,
    obsDeltaSimilar: "similar al inicio",
    contrastFocusGap: (name: string): string => `Defensor más cercano a ${name}`,
    contrastRefAtOneSec: "Jugada de referencia (+1.0 s)",
    contrastChosenAtOneSec: "Tu elección (+1.0 s)",
    contrastStartToEnd: (beforeM: string, afterM: string): string =>
      `Decisión ${beforeM} → +1.0 s ${afterM}`,
    contrastVsRefWider: (m: string): string => `+${m} más espacio vs referencia`,
    contrastVsRefTighter: (m: string): string => `${m} menos espacio vs referencia`,
    contrastVsRefSimilar: "Similar a la referencia",
    metricPassLane: "Margen en línea de pase",
    metricDriveSpace: "Margen en penetración",
    metricDriveOpen: "Carril abierto hacia el aro",
    metricRimGain: "Avance hacia el aro (1 s)",
    metricShotZone: "Posición de tiro",
    metricRimDist: "Distancia al aro",
  },
  stage: {
    keyResult: (
      name: string,
      dir: "farther" | "closer" | "same",
      size: string
    ): { lead: string; strong: string } => ({
      lead: `1 s después, el defensor más cercano a ${name} está`,
      strong:
        dir === "same"
          ? "a la misma distancia"
          : dir === "farther"
            ? `${size} m más lejos`
            : `${size} m más cerca`,
    }),
    keyResultDetail: (
      from: string,
      beforeSt: string,
      to: string,
      afterSt: string
    ): string => `${from} m (${beforeSt}) → ${to} m (${afterSt})`,
    keyResultActual: (actual: string, st: string): string =>
      ` · Referencia: ${actual} m (${st})`,
    returnedActual: "Volviste a la jugada de referencia.",
    showingMode: (actionLabel: string): string => `Mostrando rutas de ${actionLabel}.`,
    anchorBtn: (time: string): string => `Base ${time}`,
    fromStartBtn: "Inicio (0:00.0)",
    courtAria: "Posiciones en pista 2D de baloncesto",
    hoopAria: "Aro (Si tira)",
    passRole: "Si pasa",
    offense: "Ataque",
    defense: "Defensa",
    ballAssumedAria: "Posición del balón (escenario)",
    ballAria: "Posición del balón",
    emptyScenes: "No hay escenas para mostrar. Revisa el vídeo y el estado.",
    noObservation: "Sin observación (hueco > 200 ms)",
    gapSwitch: "Distancias defensivas",
    actualSwitch: "Posición de referencia +1 s",
    legendOffense: "○ Ataque",
    legendDefense: "× Defensa",
    legendBall: "Balón",
    legendNoBall: "Sin balón observado en este fotograma",
    legendBallHidden: "Balón no adoptado · Oculto",
    legendAttackMove: "Movimiento ofensivo (escenario)",
    legendDefenseMove: "Reacción defensiva (escenario)",
    legendAfterPos: "◯ Posición +1 s",
    legendAssumedAfterPos: "◯ Escenario +1 s",
    legendActualAfterPos: "◇ Referencia +1 s",
    replayAssume: "Repetir escenario",
    replayAssumeTip: "Repetir escenario (Space)",
    pause: "Pausar",
    pauseTip: "Pausar (Space)",
    play: "Reproducir",
    playTip: "Reproducir (Space)",
    stepBack: "Retroceder 0.2 s",
    stepBackTip: "Retroceder 0.2 s (←)",
    stepForward: "Avanzar 0.2 s",
    stepForwardTip: "Avanzar 0.2 s (→)",
    timelineLabel: "Posición de la línea de tiempo",
    speedLabel: (speed: number): string => `Velocidad ${speed}×`,
    speedTip: "Cambiar velocidad",
    previewDisconnected: "Vista previa sin vídeo · Reproduciendo pista 2D",
    videoDisconnected: "Vídeo original sin conexión · Reproduciendo pista 2D",
    timeProgress: (cur: string, total: string): string => `${cur} / ${total}`,
    simpleHintCanAssume:
      "Pulsa un compañero para probar un pase o el aro para probar un tiro.",
    simpleHintBallMoving:
      "El balón está en el aire; no se puede crear un escenario aquí.",
    simpleActualLegend: "Círculos numerados: escenario · ◯ inicio · ◇ referencia +1 s",
    simpleObservedCaption: "Los círculos blancos son ataque; las × son defensa.",
    simpleAssumedCaption: {
      validated_model:
        "Estimación precalculada por un modelo validado de 1 s de movimiento de los jugadores. Donde el modelo no da la posición del balón, este no se muestra. No es una probabilidad de anotar.",
      rule_based_rollout:
        "Estimación basada en reglas de 1 s de movimiento de los jugadores. El balón es solo ilustrativo. No es una probabilidad de anotar.",
    },
    experimentalTitle: "Rutas experimentales",
    experimentalDesc: (pathsVisible: boolean): string =>
      `Muestra solo 1 s estimado de movimiento de jugadores desde la base; no la trayectoria del balón ni probabilidad de anotar.${
        pathsVisible ? "" : " Pulsa Base para volver a ver las rutas."
      }`,
    missingInFrame: (names: string): string => `No observados en este fotograma: ${names}`,
    videoTitlePreview: "Vista previa por coordenadas",
    videoTitleOriginal: "Vídeo original",
    courtSyncTitle: "Sincronización 2D",
    opennessNoMetricsTip: "Sin métricas de espacio en este fotograma",
  },
  metrics: {
    dataStatus: "Estado de datos",
    reviewCount: (value: string): string => `Revisar ${value}`,
    sourceLabel: "Fuente",
    ballLabel: "Balón",
    observedFrames: "Fotogramas observados",
    reviewFrames: "Por revisar",
    whatIfTitle: "Comparación de espacio What-if",
    whatIfAside: (time: string): string => `Desde ${time}`,
    whatIfAria: "Comparación de espacio What-if",
    unitM: "En m",
    colBefore: "Inicio",
    colActual: "Ref. +1s",
    colAfter: {
      pass: "Pase +1s",
      drive: "Penetra +1s",
      shot: "Tiro +1s",
    },
    attackWidth: "Ancho ataque",
    defenseWidth: "Ancho defensa",
    meanSpace: "Espacio medio",
    missingOption: (label: string): string => `${label} (oculto)`,
    reviewBannerTitle: "Esta escena requiere revisión",
    reviewBannerFallback: "Esta escena o fotograma requiere revisión manual.",
    opennessTitle: "Espacio por atacante",
    noObs: "Sin observación",
    opennessRowAria: (player: string, defender: string): string =>
      `${player}, defensor más cercano ${defender}`,
    opennessRule: "Por jugador: Abierto ≥ 3.0 m · Medio 1.8–3.0 m · Cerrado < 1.8 m",
    noMetricsFrame: "Sin métricas de espacio en este fotograma.",
    spacingTitle: "Métricas de espacio",
    spacingAside: "Entre paréntesis: cambio respecto al fotograma anterior",
    scenesTitle: "Escenas",
    sceneCount: (n: number): string => `${n}`,
    noScenes: "No se detectaron escenas.",
    needsReview: "Por revisar",
    ready: "Listo",
    trailPlayerLabel: "Recorrido del jugador",
    trailPlayerPlaceholder: "Elegir jugador",
    offenseSection: "Ataque",
    defenseSection: "Defensa",
    clearSelection: "Quitar selección",
  },
  notes: {
    tacticalTitle: "Notas tácticas",
    coachTitle: "Notas del entrenador",
    count: (n: number): string => `${n}`,
    sandboxNotice:
      "Las notas escritas aquí solo se guardan en este navegador y se borran al recargar.",
    loginToSave: "Entra para guardar en tus propios vídeos",
    selectSceneFirst: "Selecciona una escena antes de escribir una nota.",
    contentLabel: "Contenido de la nota",
    placeholderDemo: "Anota observaciones de espacios o rotaciones en este instante…",
    placeholderCoach: "Registra espacios, rotaciones o puntos de entrenamiento…",
    placeholderNoScene: "No hay escena activa para guardar una nota.",
    saving: "Guardando…",
    addLocal: "Añadir nota temporal",
    saveNote: "Guardar nota",
    empty: "Aún no hay notas. Coloca la línea de tiempo en el instante deseado y añade una.",
    localTag: "Temp.",
    sampleTag: "Ejemplo",
    saveFailedHttp: (status: number): string => `No se pudo guardar la nota (HTTP ${status})`,
    saveFailedNetwork: "Error de red al guardar la nota.",
  },
  auth: {
    title: "Acceso de entrenador",
    subtitle: "Sube los vídeos de tu equipo y guarda notas por instante.",
    missingFields: "Introduce correo electrónico y contraseña.",
    invalidCredentials: "Correo electrónico o contraseña incorrectos.",
    networkError: "Error de red al iniciar sesión. Inténtalo de nuevo.",
    returnNotice: "Al entrar volverás al trabajo de análisis solicitado.",
    emailLabel: "Correo electrónico",
    passwordLabel: "Contraseña",
    submit: "Entrar",
    continueGuest: "Continuar sin entrar",
    modeSwitchAria: "Entrar o invitado",
    tabLogin: "Entrar",
    tabGuest: "Invitado",
    guestTitle: "Modo invitado",
    guestSubtitle: "Puedes explorar todas las demos tácticas.",
    canDoNowHeader: "Disponible ahora",
    canDoWatch: "Ver jugadas tácticas ficticias",
    canDoWhatIf: "Probar pase, penetración y tiro",
    loginAddsHeader: "Con cuenta de entrenador",
    loginAddsUpload: "Analizar vídeos de tu equipo",
    loginAddsNotes: "Guardar notas por instante",
  },
  uploader: {
    title: "Subir clip de partido",
    specHint: "MP4 (H.264), máx. 30 s, máx. 100 MB, cámara fija",
    onlyMp4: "Solo se admiten archivos MP4 (H.264).",
    unsupportedFormat: "Formato no compatible. Elige un archivo MP4.",
    tooLarge: "El archivo supera los 100 MB. Elige un MP4 de 100 MB o menos.",
    emptyFile: "No se puede subir un archivo vacío.",
    err413: "El archivo supera el límite de 100 MB (413).",
    err415: "Formato de vídeo no compatible. Usa un archivo MP4 (H.264) (415).",
    err400: "No se pudo procesar la subida. Revisa los requisitos del clip (400).",
    errHttp: (status: number): string => `Error al subir el vídeo (HTTP ${status}).`,
    errNetwork: "Error de red al subir. Inténtalo de nuevo.",
    changeFile: "Cambiar",
    dropPrefix: "Arrastra un clip MP4 aquí o ",
    pickFile: "elige un archivo",
    recommendHint: "Recomendado: clips MP4 (H.264) de cámara fija y hasta 30 s.",
    clipTitleLabel: "Título del clip (opcional)",
    clipTitlePlaceholder: "Título del clip (opcional, máx. 120 caracteres)",
    uploading: "Subiendo…",
    startAnalysis: "Iniciar análisis",
  },
  jobs: {
    loadError: "No se pudo cargar la lista de trabajos.",
    networkError: "Error de red al cargar los trabajos.",
    openDemoAria: (matchup: string, event: string): string =>
      `Abrir demo ${matchup}, ${event}`,
    recentTitle: "Análisis recientes",
    count: (n: number): string => `${n}`,
    polling: "Actualizando análisis en curso…",
    loading: "Cargando análisis…",
    emptyTitle: "Aún no hay análisis.",
    emptyDesc: "Sube un clip MP4 arriba para iniciar tu primer análisis.",
  },
  jobDetail: {
    loadJobHttp: (status: number): string =>
      `No se pudo cargar el trabajo (HTTP ${status}).`,
    loadJobNetwork: "Error de red al cargar el trabajo.",
    loadResultError: "No se pudo cargar el resultado del análisis.",
    loadResultNetwork: "Error de red al cargar el resultado.",
    loadingJob: "Cargando análisis…",
    notFoundTitle: "Trabajo no encontrado o sin permiso",
    notFoundDesc: "Puede haberse eliminado o pertenecer a otra cuenta.",
    backToJobs: "Volver a trabajos",
    loadErrorTitle: "No se pudo cargar el trabajo",
    backToJobsShort: "Trabajos",
    currentState: "Estado:",
    pendingHint:
      "La vista de resultados se abrirá automáticamente al finalizar (comprobando cada 2 s).",
    failedTitle: "Error al analizar el vídeo",
    failedUnknown: "El análisis falló por un error inesperado.",
    errorCodeLabel: "Código de error:",
    backToUpload: "Volver y subir de nuevo",
    loadingResult: "Cargando resultado…",
  },
  time: {
    seconds: (s: string): string => `${s} s`,
  },
};
