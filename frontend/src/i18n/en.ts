import type { TranslationDict } from "./ko";

export const en: TranslationDict = {
  meta: {
    title: "CourtLab — Basketball Video & 2D Court Analysis",
    description:
      "Upload basketball clips to review synced game footage, 2D court tracking, spacing metrics, and timestamped coach notes.",
    ogTitle: "CourtLab — Basketball Video & 2D Court Analysis",
    ogDescription:
      "Explore synced basketball footage, 2D court spacing, What-if comparisons, and timestamped coach notes in one view.",
  },
  app: {
    checkingSession: "Checking session…",
  },
  header: {
    navLabel: "Main navigation",
    homeAria: "Go to CourtLab home",
    jobs: "Jobs",
    toDark: "Switch to dark mode",
    toLight: "Switch to light mode",
    darkMode: "Dark mode",
    lightMode: "Light mode",
    login: "Log in",
    logout: "Log out",
    language: "Choose language",
    gameMode: "Game mode",
    detailedAnalysis: "Detailed analysis",
  },
  mode: {
    actual: "Reference play",
    pass: "If pass",
    drive: "If drive",
    shot: "If shot",
  },
  action: {
    pass: "Pass",
    drive: "Drive",
    shot: "Shot",
  },
  space: {
    open: "Open",
    moderate: "Moderate",
    tight: "Tight",
  },
  jobState: {
    queued: "Queued",
    processing: "Processing",
    ready: "Ready",
    review_required: "Needs review",
    failed: "Failed",
  },
  issue: {
    missing_players: {
      label: "Missing players",
      detail:
        "Some players were occluded or undetected, so spacing metrics were not computed.",
    },
    unstable_tracks: {
      label: "Unstable tracks",
      detail:
        "Player tracks may jitter or swap IDs; verify alongside the original video.",
    },
    uncalibrated: {
      label: "Court calibration needed",
      detail:
        "Camera angle or court landmarks are not fully aligned, so distances may differ.",
    },
    quality_unreviewed: {
      label: "Quality unreviewed",
      detail: "Automated tracking output has not yet been reviewed for quality.",
    },
  },
  source: {
    nba_sportvu_demo: {
      label: "NBA SportVU tracking",
      caveat:
        "Player and ball coordinates are measured SportVU tracking data. The preview video is rendered from these coordinates, not broadcast footage.",
    },
    user_video: {
      label: "Upload analysis · WM-09",
      caveat:
        "Automated tracking output. Missing players or ID switches can occur; verify alongside the original video.",
    },
    synthetic: {
      label: "Synthetic sample",
      caveat: "Synthetic sample data for feature verification, not a real game.",
    },
    open_dataset_demo: {
      label: "Open dataset demo",
      caveat: "Demo built from a public dataset. Verify alongside the original source.",
    },
    fictional_curated_demo: {
      label: "Fictional scenario · Rule-based example",
      caveat: "Teams, players and movements are all invented. This is not a real game.",
    },
  },
  ball: {
    verified: "Ball position shown",
    unverified_hidden: "Not adopted in WM-09 · Hidden",
    not_available: "No ball data",
  },
  compare: {
    sourceBadge: {
      validated_model: "Validated model",
      rule_based_rollout: "Rule-based rollout",
    },
    title: "How far are defenders 1 s later?",
    from: (time: string): string => `From ${time}`,
    plusOneSec: "(+1.0 s)",
    groupAria: "Compare outcomes 1 s later",
    widest: "Most space",
    mostOpen: (player: string, dist: string): string => `Most open: ${player} · ${dist}`,
    receiver: (name: string): string => `Receiver: ${name}`,
    realAlso: (actionLabel: string): string =>
      `Reference play was also ${actionLabel.toLowerCase()} · computed path`,
    disclaimer:
      "Compares space by defender distance. It is not a scoring probability or a “right answer”. Average nearest-defender distance for the 5 attackers: Open ≥ 2.7 m · Moderate 2.0–2.7 m · Tight < 2.0 m. (What-if paths are experimental scenarios.)",
    deltaNone: "No reference play to compare",
    deltaActual: (signedM: string): string => `${signedM} m vs start`,
    deltaSimilar: "Similar to reference",
    deltaMore: (m: string): string => `+${m} m vs reference`,
    deltaLess: (m: string): string => `${m} m tighter than reference`,
    headlineNone: "No data to compare 1 s later.",
    quoteName: (name: string): string => `“${name}”`,
    joinNames: (names: string[]): string => names.join(", "),
    headlineLead: (n: number, names: string, mean: string, st: string): string =>
      `Of ${n} options, defenders are farthest away 1 s later in ${names} (avg. ${mean} · ${st}).`,
    headlineSimilar: (real: string, st: string): string =>
      `That is similar to the reference play (${real} · ${st}).`,
    headlineMore: (real: string, st: string, gap: string): string =>
      `That is ${gap} m more than the reference play (${real} · ${st}).`,
  },
  question: {
    pass: (actor: string, receiver: string): string =>
      `What if ${actor} had passed to ${receiver}?`,
    /** The receiver is not known. */
    passUnknown: (actor: string): string => `What if ${actor} had passed?`,
    drive: (actor: string): string => `What if ${actor} had driven?`,
    shot: (actor: string): string => `What if ${actor} had shot?`,
    demo: {
      "curated-pick-and-roll": "What if Solvane had passed instead of driving?",
      "curated-weakside-kickout": "What if Novarin had driven instead of passing to the far wing?",
      "curated-transition-split": "What if Vexley had passed instead of pulling up for three?",
      "nba-2015-xmas-cle-gsw": "What if LeBron had passed instead of driving?",
      "nba-2016-gsw-cle":
        "What if the Warriors had driven instead of swinging it to Barnes?",
      "nba-2015-xmas-sas-hou":
        "What if the Spurs had driven instead of finding Green on the weak side?",
      "nba-2015-xmas-lac-lal": "What if Kobe had shot instead of passing to Nance?",
    },
  },
  landing: {
    demoTabsAria: "Select demo game",
    demoTitle: "Curated tactical demos",
    loginAsideAria: "Sign in",
    loadError: "Could not load the demo.",
    retry: "Retry",
    emptyDemos: "No demos are available right now.",
    notFoundTitle: "Demo not found.",
    notFoundDesc: "Choose another game above.",
    loadingDemo: "Loading demo…",
    openedAnnouncement: (matchup: string): string => `Opened ${matchup} demo.`,
    watchFromStart: "Watch from start (0:00.0)",
    compareHere: "Compare from here",
    toRecommended: "Jump to key moment",
  },
  game: {
    title: "What-if Basketball Decision Game",
    subtitle: "Watch the play, stop at the key moment, then choose to pass, drive or shoot and compare both courts side by side.",
    progress: (done: number, total: number): string =>
      `${done} / ${total} complete`,
    play: "Play",
    playedBadge: "Done",
    sceneContext: {
      "curated-pick-and-roll": {
        badge: "Pick-and-roll",
        title: "High pick-and-roll",
        situation: "Just off a screen at the top, with a choice to make before the defense closes in",
      },
      "curated-weakside-kickout": {
        badge: "Paint touch",
        title: "Collapsing help defense",
        situation: "Driving into the paint as help defenders collapse—decide the next move",
      },
      "curated-transition-split": {
        badge: "Early offense",
        title: "Secondary break",
        situation: "You reach the top before the defense is set. Decide quickly",
      },
    },
    watchStatus: "Playing the scene… It stops automatically at the decision point",
    watchReplaying: "Replaying the setup…",
    ballHandler: (name: string): string =>
      `Ball handler · ${name}`,
    decisionPrompt: "What would you do?",
    decisionHint: "You can also tap a teammate’s number on the court to choose who gets the pass.",
    replaySetup: "Replay the setup",
    backToScenes: "All scenes",
    action: {
      pass: "Pass",
      drive: "Drive",
      shot: "Shot",
    },
    passTargetLabel: "Choose a teammate to pass to",
    choosePass: (name: string): string =>
      `Pass to ${name}`,
    leftCourtTitle: "Reference play",
    rightCourtTitle: "Your play",
    rightCourtWithAction: (actionLabel: string): string =>
      `Your play · ${actionLabel}`,
    rightCourtPassTo: (receiverName: string): string =>
      `Your play · Pass to ${receiverName}`,
    referenceLabelFictional: "Reference play (fictional example)",
    referenceLabelObserved: "Reference play (observed data)",
    alternativeLabelRule: "Hypothetical play (rule-based)",
    alternativeLabelModel: "Hypothetical play (validated model)",
    replayBoth: "Replay both",
    switchChoiceLabel: "Compare another choice",
    tryAnother: "Try another choice",
    nextScene: "Next scene",
    viewDetailedAnalysis: "View detailed analysis",
    allScenesDoneTitle: "You’ve played every scene",
    allScenesDoneDesc: "Compare other choices again, or explore the court metrics in detailed analysis.",
    playAgain: "Play again from the start",
    explainTitle: "Key observations",
    explainFootnote: "This does not claim a success probability or a right answer. It shows only positions and distances found in the data.",
    noBallPathNote: "There is no ball path data for this choice, so only player movement is shown.",
    shotZone: {
      paint: "Paint",
      midrange: "Mid-range",
      corner_three: "Corner three",
      wing_three: "Wing three",
      top_three: "Top three",
    },
    obsPassReceiverGap: (name: string, afterM: string, deltaText: string): string =>
      `One second later, the nearest defender is ${afterM} from ${name} (${deltaText}).`,
    obsPassLane: (clearanceM: string): string =>
      `At the decision point, the nearest defender is ${clearanceM} from the passing lane.`,
    obsDriveHandlerGap: (name: string, afterM: string, deltaText: string): string =>
      `One second into the drive, the nearest defender is ${afterM} from ${name} (${deltaText}).`,
    obsDriveSpace: (spaceM: string | null, rimGainM: string | null): string => {
      const space =
        spaceM === null
          ? "Few defenders stand ahead of the drive, so there is open space toward the rim."
          : `At the decision point, the nearest defender is ${spaceM} from the driving lane to the rim.`;
      return rimGainM === null ? space : `${space} In one second, the ball handler gets ${rimGainM} closer to the rim.`;
    },
    obsShotContest: (name: string, beforeM: string, afterM: string): string =>
      `The nearest defender is ${beforeM} from ${name} at the decision point and ${afterM} one second later.`,
    obsShotLocation: (zone: string, rimDistM: string): string =>
      `Shot location: ${zone}, ${rimDistM} from the rim.`,
    obsRefComparison: (refM: string): string =>
      `Gap one second later in the reference play: ${refM}`,
    obsDeltaWider: (m: string): string =>
      `+${m} vs start`,
    obsDeltaTighter: (m: string): string =>
      `-${m} vs start`,
    obsDeltaSimilar: "similar to the start",
    contrastFocusGap: (name: string): string => `${name}'s nearest defender`,
    contrastRefAtOneSec: "Reference play (+1.0 s)",
    contrastChosenAtOneSec: "Your choice (+1.0 s)",
    contrastStartToEnd: (beforeM: string, afterM: string): string =>
      `Decision ${beforeM} → +1.0 s ${afterM}`,
    contrastVsRefWider: (m: string): string => `+${m} more space vs reference`,
    contrastVsRefTighter: (m: string): string => `${m} tighter vs reference`,
    contrastVsRefSimilar: "Similar to reference",
    metricPassLane: "Passing-lane clearance",
    metricDriveSpace: "Driving-lane clearance",
    metricDriveOpen: "Open lane ahead",
    metricRimGain: "Gain toward rim (1 s)",
    metricShotZone: "Shot location",
    metricRimDist: "Distance to rim",
  },
  stage: {
    keyResult: (
      name: string,
      dir: "farther" | "closer" | "same",
      size: string
    ): { lead: string; strong: string } => ({
      lead: `1 s later, ${name}'s nearest defender is`,
      strong:
        dir === "same"
          ? "at the same distance"
          : dir === "farther"
            ? `${size} m farther away`
            : `${size} m closer`,
    }),
    keyResultDetail: (
      from: string,
      beforeSt: string,
      to: string,
      afterSt: string
    ): string => `${from} m (${beforeSt}) → ${to} m (${afterSt})`,
    keyResultActual: (actual: string, st: string): string =>
      ` · Reference: ${actual} m (${st})`,
    returnedActual: "Returned to reference play view.",
    showingMode: (actionLabel: string): string => `Showing ${actionLabel} scenario paths.`,
    anchorBtn: (time: string): string => `Anchor ${time}`,
    fromStartBtn: "From start (0:00.0)",
    courtAria: "2D basketball court player positions",
    hoopAria: "Hoop (If shot)",
    passRole: "If pass",
    offense: "Offense",
    defense: "Defense",
    ballAssumedAria: "Ball position (scenario)",
    ballAria: "Ball position",
    emptyScenes: "No scenes to display. Check the video and review status.",
    noObservation: "No observation (> 200 ms gap)",
    gapSwitch: "Defender gaps",
    actualSwitch: "Reference +1 s positions",
    legendOffense: "○ Offense",
    legendDefense: "× Defense",
    legendBall: "Ball",
    legendNoBall: "No ball observed in this frame",
    legendBallHidden: "Ball not adopted · Hidden",
    legendAttackMove: "Offense scenario path",
    legendDefenseMove: "Defense scenario response",
    legendAfterPos: "◯ +1 s position",
    legendAssumedAfterPos: "◯ Scenario +1 s",
    legendActualAfterPos: "◇ Reference +1 s",
    replayAssume: "Replay scenario",
    replayAssumeTip: "Replay scenario (Space)",
    pause: "Pause",
    pauseTip: "Pause (Space)",
    play: "Play",
    playTip: "Play (Space)",
    stepBack: "Back 0.2 s",
    stepBackTip: "Back 0.2 s (←)",
    stepForward: "Forward 0.2 s",
    stepForwardTip: "Forward 0.2 s (→)",
    timelineLabel: "Timeline position",
    speedLabel: (speed: number): string => `Playback speed ${speed}×`,
    speedTip: "Toggle playback speed",
    previewDisconnected: "Preview video unavailable · Playing 2D court on timeline",
    videoDisconnected: "Original video unavailable · Playing 2D court on timeline",
    timeProgress: (cur: string, total: string): string => `${cur} / ${total}`,
    simpleHintCanAssume: "Click a teammate to test a pass, or the hoop to test a shot.",
    simpleHintBallMoving: "The ball is in flight, so scenarios are paused here.",
    simpleActualLegend: "Numbered discs: scenario move · ◯ start · ◇ reference +1 s",
    simpleObservedCaption: "White circles are offense; × marks are defense.",
    simpleAssumedCaption: {
      validated_model:
        "A validated model's precomputed estimate of 1 s of player movement. Where the model gives no ball position, no ball is shown. This is not a scoring probability.",
      rule_based_rollout:
        "A rule-based estimate of 1 s of player movement. The ball is only an illustration. This is not a scoring probability.",
    },
    experimentalTitle: "Experimental scenario paths",
    experimentalDesc: (pathsVisible: boolean): string =>
      `Shows 1 s of estimated player movement from the anchor only—not ball trajectory or scoring probability.${
        pathsVisible ? "" : " Press Anchor to view the paths again."
      }`,
    missingInFrame: (names: string): string => `Not observed in frame: ${names}`,
    videoTitlePreview: "Coordinate preview",
    videoTitleOriginal: "Original game video",
    courtSyncTitle: "2D court sync",
    opennessNoMetricsTip: "No spacing metrics for this frame",
  },
  metrics: {
    dataStatus: "Data status",
    reviewCount: (value: string): string => `Review ${value}`,
    sourceLabel: "Source",
    ballLabel: "Ball",
    observedFrames: "Observed frames",
    reviewFrames: "Needs review",
    whatIfTitle: "What-if spacing comparison",
    whatIfAside: (time: string): string => `From ${time}`,
    whatIfAria: "What-if spacing comparison",
    unitM: "Unit: m",
    colBefore: "Start",
    colActual: "Ref. +1s",
    colAfter: {
      pass: "Pass +1s",
      drive: "Drive +1s",
      shot: "Shot +1s",
    },
    attackWidth: "Offense width",
    defenseWidth: "Defense width",
    meanSpace: "Avg. space",
    missingOption: (label: string): string => `${label} (missing)`,
    reviewBannerTitle: "This scene needs review",
    reviewBannerFallback: "This scene or frame requires manual review.",
    opennessTitle: "Offense defender space",
    noObs: "No observation",
    opennessRowAria: (player: string, defender: string): string =>
      `${player}, nearest defender ${defender}`,
    opennessRule: "Per player: Open ≥ 3.0 m · Moderate 1.8–3.0 m · Tight < 1.8 m",
    noMetricsFrame: "No spacing metrics for this frame.",
    spacingTitle: "Spacing metrics",
    spacingAside: "Parentheses show change vs. previous frame",
    scenesTitle: "Scenes",
    sceneCount: (n: number): string => `${n}`,
    noScenes: "No scenes detected.",
    needsReview: "Needs review",
    ready: "Ready",
    trailPlayerLabel: "Player movement trail",
    trailPlayerPlaceholder: "Select player",
    offenseSection: "Offense",
    defenseSection: "Defense",
    clearSelection: "Clear selection",
  },
  notes: {
    tacticalTitle: "Tactical notes",
    coachTitle: "Coach notes",
    count: (n: number): string => `${n}`,
    sandboxNotice:
      "Notes written here stay in this browser only and clear on refresh.",
    loginToSave: "Log in to save on your own clips",
    selectSceneFirst: "Select a scene before adding a note.",
    contentLabel: "Note content",
    placeholderDemo: "Jot down spacing or rotation observations at this moment…",
    placeholderCoach: "Record spacing, rotations, or coaching points at this moment…",
    placeholderNoScene: "No active scene to attach a note.",
    saving: "Saving…",
    addLocal: "Add temporary note",
    saveNote: "Save note",
    empty: "No saved notes yet. Move the timeline to any moment to leave a note.",
    localTag: "Temp",
    sampleTag: "Sample",
    saveFailedHttp: (status: number): string => `Failed to save note (HTTP ${status})`,
    saveFailedNetwork: "Network error while saving note.",
  },
  auth: {
    title: "Coach log in",
    subtitle: "Upload your team's game clips and save timestamped notes.",
    missingFields: "Enter both email and password.",
    invalidCredentials: "Incorrect email or password.",
    networkError: "Network error while logging in. Please try again.",
    returnNotice: "After logging in, you will return to the requested job.",
    emailLabel: "Email",
    passwordLabel: "Password",
    submit: "Log in",
    continueGuest: "Continue without logging in",
    modeSwitchAria: "Log in or guest",
    tabLogin: "Log in",
    tabGuest: "Guest",
    guestTitle: "Browsing as guest",
    guestSubtitle: "All tactical demos are open to explore.",
    canDoNowHeader: "Available now",
    canDoWatch: "Watch fictional tactical scenes",
    canDoWhatIf: "Compare pass, drive & shot What-ifs",
    loginAddsHeader: "With a coach account",
    loginAddsUpload: "Analyze your own team clips",
    loginAddsNotes: "Save timestamped notes",
  },
  uploader: {
    title: "Upload game clip",
    specHint: "MP4 (H.264), up to 30 s, up to 100 MB, fixed-camera clip",
    onlyMp4: "Only MP4 (H.264) files can be uploaded.",
    unsupportedFormat: "Unsupported file format. Choose an MP4 file.",
    tooLarge: "File exceeds 100 MB. Choose an MP4 file of 100 MB or less.",
    emptyFile: "Cannot upload an empty file.",
    err413: "File size exceeds the 100 MB limit (413).",
    err415: "Unsupported video format. Please upload an MP4 (H.264) file (415).",
    err400: "Upload could not be processed. Check the clip requirements (400).",
    errHttp: (status: number): string => `Upload failed (HTTP ${status}).`,
    errNetwork: "Network error during upload. Please try again.",
    changeFile: "Change",
    dropPrefix: "Drop an MP4 clip here or ",
    pickFile: "choose a file",
    recommendHint: "Fixed-camera MP4 (H.264) clips of 30 seconds or less work best.",
    clipTitleLabel: "Clip title (optional)",
    clipTitlePlaceholder: "Clip title (optional, max 120 chars)",
    uploading: "Uploading…",
    startAnalysis: "Start analysis",
  },
  jobs: {
    loadError: "Could not load jobs.",
    networkError: "Network error while loading jobs.",
    openDemoAria: (matchup: string, event: string): string =>
      `Open ${matchup}, ${event} demo`,
    recentTitle: "Recent analysis jobs",
    count: (n: number): string => `${n}`,
    polling: "Auto-refreshing in-progress jobs…",
    loading: "Loading analysis jobs…",
    emptyTitle: "No analysis jobs yet.",
    emptyDesc: "Upload an MP4 game clip above to start your first analysis.",
  },
  jobDetail: {
    loadJobHttp: (status: number): string => `Could not load job (HTTP ${status}).`,
    loadJobNetwork: "Network error while loading job.",
    loadResultError: "Could not load analysis result.",
    loadResultNetwork: "Network error while loading analysis result.",
    loadingJob: "Loading analysis job…",
    notFoundTitle: "Analysis job not found or inaccessible",
    notFoundDesc: "It may have been deleted or belong to another coach account.",
    backToJobs: "Back to jobs",
    loadErrorTitle: "Could not load job",
    backToJobsShort: "Jobs",
    currentState: "Status:",
    pendingHint:
      "The result view opens automatically once analysis finishes (checking every 2 s).",
    failedTitle: "Video analysis failed",
    failedUnknown: "Analysis failed due to an unexpected error.",
    errorCodeLabel: "Error code:",
    backToUpload: "Back to jobs and try again",
    loadingResult: "Loading analysis result…",
  },
  time: {
    seconds: (s: string): string => `${s} s`,
  },
};
