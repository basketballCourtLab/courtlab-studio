import type {
  BallStatus,
  DataSource,
  JobState,
  PredictionAction,
  ReviewIssue,
} from "../types/api";
import type { ShotZone } from "../lib/gameMetrics";

export const ko = {
  meta: {
    title: "CourtLab — 농구 경기 영상 분석",
    description:
      "농구 경기 클립을 업로드하고 원본 영상과 2D 코트 트래킹, 공간 지표, 코치 메모를 함께 분석하세요.",
    ogTitle: "CourtLab — 농구 경기 영상 분석",
    ogDescription:
      "원본 경기 영상과 2D 코트 동기화, 공격·수비 간격 지표, 시점별 코치 메모를 한 화면에서 확인합니다.",
  },
  app: {
    checkingSession: "세션 확인 중…",
  },
  header: {
    navLabel: "주 메뉴",
    homeAria: "CourtLab 홈으로 이동",
    jobs: "작업 목록",
    toDark: "다크 모드로 전환",
    toLight: "라이트 모드로 전환",
    darkMode: "다크 모드",
    lightMode: "라이트 모드",
    login: "코치 로그인",
    logout: "로그아웃",
    language: "언어 선택",
    gameMode: "게임 모드",
    detailedAnalysis: "상세 분석",
  },
  mode: {
    actual: "기준 전개",
    pass: "패스 가정",
    drive: "돌파 가정",
    shot: "슛 가정",
  } as Record<"actual" | PredictionAction, string>,
  action: {
    pass: "패스",
    drive: "돌파",
    shot: "슛",
  } as Record<PredictionAction, string>,
  space: {
    open: "여유 있음",
    moderate: "보통",
    tight: "막힘",
  } as Record<"open" | "moderate" | "tight", string>,
  jobState: {
    queued: "대기",
    processing: "분석 중",
    ready: "열기 가능",
    review_required: "검토 필요",
    failed: "오류",
  } as Record<JobState, string>,
  issue: {
    missing_players: {
      label: "선수 누락",
      detail:
        "일부 선수가 화면에서 가려졌거나 인식되지 않아 간격 지표를 계산하지 않았습니다.",
    },
    unstable_tracks: {
      label: "추적 불안정",
      detail:
        "선수 위치 추적이 흔들리거나 번호가 바뀔 수 있어 원본 영상과 함께 확인이 필요합니다.",
    },
    uncalibrated: {
      label: "코트 보정 필요",
      detail:
        "카메라 각도나 코트 기준선이 충분히 맞춰지지 않아 실제 거리와 차이가 날 수 있습니다.",
    },
    quality_unreviewed: {
      label: "품질 미검토",
      detail: "자동 분석 결과에 대한 품질 확인이 아직 완료되지 않았습니다.",
    },
  } as Record<ReviewIssue, { label: string; detail: string }>,
  source: {
    nba_sportvu_demo: {
      label: "NBA SportVU 실측",
      caveat:
        "선수와 공은 SportVU 실측 좌표입니다. 영상은 이 좌표로 만든 프리뷰이며 중계 화면이 아닙니다.",
    },
    user_video: {
      label: "업로드 분석 · WM-09",
      caveat:
        "자동 추적 결과입니다. 선수 누락과 번호 바뀜이 있을 수 있어 원본 영상과 함께 확인하세요.",
    },
    synthetic: {
      label: "합성 샘플",
      caveat: "기능 확인용 합성 데이터이며 실제 경기가 아닙니다.",
    },
    open_dataset_demo: {
      label: "공개 데이터셋 데모",
      caveat: "공개 데이터셋으로 만든 데모입니다. 원본 자료와 함께 확인하세요.",
    },
    fictional_curated_demo: {
      label: "가상 시나리오 · 규칙 기반 예시",
      caveat: "팀, 선수, 움직임을 모두 직접 창작한 가상 장면이며 실제 경기가 아닙니다.",
    },
  } as Record<DataSource, { label: string; caveat: string }>,
  ball: {
    verified: "공 위치 표시",
    unverified_hidden: "WM-09 기준 미채택 · 숨김",
    not_available: "공 정보 없음",
  } as Record<BallStatus, string>,
  compare: {
    sourceBadge: {
      validated_model: "검증된 모델",
      rule_based_rollout: "규칙 기반 롤아웃",
    },
    title: "1초 뒤, 수비와 얼마나 떨어질까?",
    from: (time: string): string => `기준 ${time}`,
    plusOneSec: "(+1.0초)",
    groupAria: "1초 뒤 결과 비교",
    widest: "가장 여유",
    mostOpen: (player: string, dist: string): string => `최대 여유: ${player} · ${dist}`,
    receiver: (name: string): string => `받는 선수: ${name}`,
    realAlso: (actionLabel: string): string =>
      `기준 전개의 선택도 ${actionLabel} · 계산한 가정 경로`,
    disclaimer:
      "득점 확률이나 ‘정답’이 아닌 수비 거리 기준 공간 비교입니다. 공격수 5명의 최근접 수비 거리 평균 기준: 여유 있음 ≥ 2.7 m · 보통 2.0–2.7 m · 막힘 < 2.0 m (가정 경로는 실험 시나리오)",
    deltaNone: "비교할 기준 전개 없음",
    deltaActual: (signedM: string): string => `시작 대비 ${signedM} m`,
    deltaSimilar: "기준 전개와 비슷",
    deltaMore: (m: string): string => `기준 전개보다 +${m} m 여유`,
    deltaLess: (m: string): string => `기준 전개보다 ${m} m 더 붙음`,
    headlineNone: "1초 뒤를 비교할 수 있는 기록이 없습니다.",
    quoteName: (name: string): string => `‘${name}’`,
    joinNames: (names: string[]): string => names.join(", "),
    headlineLead: (n: number, names: string, mean: string, st: string): string =>
      `${n}가지 중 1초 뒤 수비와 가장 멀어지는 쪽은 ${names}입니다(평균 ${mean} · ${st}).`,
    headlineSimilar: (real: string, st: string): string =>
      `기준 전개의 1초 뒤(${real} · ${st})와 비슷합니다.`,
    headlineMore: (real: string, st: string, gap: string): string =>
      `기준 전개의 1초 뒤(${real} · ${st})보다 ${gap} m 더 여유가 생깁니다.`,
  },
  question: {
    pass: (actor: string, receiver: string): string =>
      `만약 ${actor} 선수가 ${receiver} 선수에게 패스했다면?`,
    /** The receiver is not known. */
    passUnknown: (actor: string): string => `만약 ${actor} 선수가 패스했다면?`,
    drive: (actor: string): string => `만약 ${actor} 선수가 돌파했다면?`,
    shot: (actor: string): string => `만약 ${actor} 선수가 슛했다면?`,
    demo: {
      "curated-pick-and-roll": "만약 솔베인이 직접 돌파하지 않고 패스했다면?",
      "curated-weakside-kickout": "만약 노바린이 반대편 윙으로 패스하지 않고 돌파했다면?",
      "curated-transition-split": "만약 벡슬리가 풀업 3점 대신 패스했다면?",
      "nba-2015-xmas-cle-gsw": "만약 르브론이 직접 돌파하지 않고 패스했다면?",
      "nba-2016-gsw-cle": "만약 반대편 반스에게 돌리지 않고 돌파했다면?",
      "nba-2015-xmas-sas-hou": "만약 약측 그린에게 넘기지 않고 돌파했다면?",
      "nba-2015-xmas-lac-lal": "만약 코비가 낸스에게 내주지 않고 직접 슛했다면?",
    } as Record<string, string>,
  },
  landing: {
    demoTabsAria: "데모 경기 선택",
    demoTitle: "전술 What-if 데모",
    loginAsideAria: "로그인",
    loadError: "데모를 불러오지 못했습니다.",
    retry: "다시 시도",
    emptyDemos: "현재 볼 수 있는 데모가 없습니다.",
    notFoundTitle: "데모를 찾을 수 없습니다.",
    notFoundDesc: "위에서 다른 경기를 선택해 주세요.",
    loadingDemo: "데모를 불러오는 중…",
    openedAnnouncement: (matchup: string): string => `${matchup} 데모를 열었습니다.`,
    watchFromStart: "처음부터 보기 (0:00.0)",
    compareHere: "이 순간으로 비교",
    toRecommended: "추천 순간으로",
  },
  game: {
    title: "What-if 농구 판단 게임",
    subtitle: "장면을 보고 순간을 멈춘 뒤, 직접 패스·돌파·슛을 골라 두 코트에서 바로 비교해 보세요.",
    progress: (done: number, total: number): string =>
      `${done} / ${total} 완료`,
    play: "플레이",
    playedBadge: "완료",
    sceneContext: {
      "curated-pick-and-roll": {
        badge: "픽앤롤",
        title: "하이 픽앤롤",
        situation: "톱에서 스크린을 받은 직후, 수비가 붙기 전 선택의 순간",
      },
      "curated-weakside-kickout": {
        badge: "페인트 터치",
        title: "안쪽으로 좁혀든 수비",
        situation: "페인트를 공략하며 수비가 안쪽으로 좁혀든 순간, 다음 선택을 결정하세요",
      },
      "curated-transition-split": {
        badge: "얼리 오펜스",
        title: "세컨더리 브레이크",
        situation: "수비 정비가 끝나기 전 톱에 도착한 순간, 빠르게 판단하세요",
      },
    } as Record<string, { badge: string; title: string; situation: string }>,
    watchStatus: "장면 재생 중… 판단 시점에서 자동으로 멈춥니다",
    watchReplaying: "준비 장면 다시 보는 중…",
    ballHandler: (name: string): string =>
      `볼 핸들러 · ${name}`,
    decisionPrompt: "당신이라면 어떤 선택을 하시겠습니까?",
    decisionHint: "코트에서 동료 번호를 직접 눌러 패스 대상을 고를 수도 있습니다.",
    replaySetup: "준비 장면 다시 보기",
    backToScenes: "장면 목록",
    action: {
      pass: "패스",
      drive: "돌파",
      shot: "슛",
    } as Record<PredictionAction, string>,
    passTargetLabel: "패스할 동료 선택",
    choosePass: (name: string): string =>
      `${name}에게 패스`,
    leftCourtTitle: "기준 전개",
    rightCourtTitle: "내가 선택한 전개",
    rightCourtWithAction: (actionLabel: string): string =>
      `내가 선택한 전개 · ${actionLabel}`,
    rightCourtPassTo: (receiverName: string): string =>
      `내가 선택한 전개 · ${receiverName}에게 패스`,
    referenceLabelFictional: "기준 전개 (가상 예시)",
    referenceLabelObserved: "기준 전개 (관측 데이터)",
    alternativeLabelRule: "가상 전개 (규칙 기반)",
    alternativeLabelModel: "가상 전개 (검증 모델)",
    replayBoth: "동시 다시 재생",
    switchChoiceLabel: "다른 선택 바로 비교",
    tryAnother: "다른 선택 해보기",
    nextScene: "다음 장면",
    viewDetailedAnalysis: "상세 분석 보기",
    allScenesDoneTitle: "준비된 장면을 모두 플레이했습니다",
    allScenesDoneDesc: "다른 선택을 다시 비교하거나 상세 분석에서 코트 지표를 자세히 살펴보세요.",
    playAgain: "처음부터 다시 플레이",
    explainTitle: "핵심 관찰",
    explainFootnote: "성공 확률이나 정답을 단정하지 않습니다. 데이터에서 확인된 위치와 거리만 표시합니다.",
    noBallPathNote: "이 선택에는 별도 공 궤적 데이터가 없어 선수 움직임만 표시합니다.",
    shotZone: {
      paint: "페인트 존",
      midrange: "미드레인지",
      corner_three: "코너 3점",
      wing_three: "윙 3점",
      top_three: "톱 3점",
    } as Record<ShotZone, string>,
    /** Distances below are already formatted with their unit, e.g. “1.8 m”. */
    obsPassReceiverGap: (name: string, afterM: string, deltaText: string): string =>
      `${name}의 1초 뒤 최근접 수비 거리는 ${afterM}입니다 (${deltaText}).`,
    obsPassLane: (clearanceM: string): string =>
      `판단 시점 패스 경로와 가장 가까운 수비 거리는 ${clearanceM}입니다.`,
    obsDriveHandlerGap: (name: string, afterM: string, deltaText: string): string =>
      `돌파 1초 뒤 ${name}의 최근접 수비 거리는 ${afterM}입니다 (${deltaText}).`,
    /** `spaceM` null: no defender level or ahead. `rimGainM` null: unknown, or no closer to the rim. */
    obsDriveSpace: (spaceM: string | null, rimGainM: string | null): string => {
      const space =
        spaceM === null
          ? "돌파 방향 앞쪽에 막아선 수비가 적어 림 방향 공간이 열려 있습니다."
          : `판단 시점 림 방향 돌파 경로와 가장 가까운 수비 거리는 ${spaceM}입니다.`;
      return rimGainM === null ? space : `${space} 1초 동안 림에 ${rimGainM} 가까워집니다.`;
    },
    obsShotContest: (name: string, beforeM: string, afterM: string): string =>
      `${name}의 최근접 수비 거리는 판단 시점 ${beforeM}, 1초 뒤 ${afterM}입니다.`,
    obsShotLocation: (zone: string, rimDistM: string): string =>
      `슛 위치는 ${zone}, 림까지 거리는 ${rimDistM}입니다.`,
    obsRefComparison: (refM: string): string =>
      `기준 전개 1초 뒤 간격: ${refM}`,
    obsDeltaWider: (m: string): string =>
      `시작 대비 +${m} 여유`,
    obsDeltaTighter: (m: string): string =>
      `시작 대비 -${m} 좁아짐`,
    obsDeltaSimilar: "시작과 비슷한 간격",
    contrastFocusGap: (name: string): string => `${name} 최근접 수비 거리`,
    contrastRefAtOneSec: "기준 전개 (+1.0초)",
    contrastChosenAtOneSec: "내가 선택한 전개 (+1.0초)",
    contrastStartToEnd: (beforeM: string, afterM: string): string =>
      `판단 시점 ${beforeM} → 1초 뒤 ${afterM}`,
    contrastVsRefWider: (m: string): string => `기준 전개보다 +${m} 더 여유`,
    contrastVsRefTighter: (m: string): string => `기준 전개보다 ${m} 더 좁아짐`,
    contrastVsRefSimilar: "기준 전개와 비슷한 간격",
    metricPassLane: "패스 경로 수비 거리",
    metricDriveSpace: "돌파 경로 수비 거리",
    metricDriveOpen: "전방 수비 적음 (열린 공간)",
    metricRimGain: "1초 림 방향 전진",
    metricShotZone: "슛 위치",
    metricRimDist: "림까지 거리",
  },
  stage: {
    keyResult: (
      name: string,
      dir: "farther" | "closer" | "same",
      size: string
    ): { lead: string; strong: string } => ({
      lead: `1초 뒤, 수비가 ${name}에게${dir === "farther" ? "서" : ""}`,
      strong:
        dir === "same"
          ? "그대로 붙어 있습니다"
          : dir === "farther"
            ? `${size} m 멀어집니다`
            : `${size} m 더 붙습니다`,
    }),
    keyResultDetail: (
      from: string,
      beforeSt: string,
      to: string,
      afterSt: string
    ): string => `${from} m(${beforeSt}) → ${to} m(${afterSt})`,
    keyResultActual: (actual: string, st: string): string =>
      ` · 기준 전개는 ${actual} m(${st})`,
    returnedActual: "기준 전개 화면으로 돌아왔습니다.",
    showingMode: (actionLabel: string): string => `${actionLabel} 가정 경로를 표시합니다.`,
    anchorBtn: (time: string): string => `기준 시점 ${time}`,
    fromStartBtn: "처음부터 (0:00.0)",
    courtAria: "2D 농구 코트 선수 위치",
    hoopAria: "골대 (슛 가정)",
    passRole: "패스 가정",
    offense: "공격",
    defense: "수비",
    ballAssumedAria: "공 위치 (가정)",
    ballAria: "공 위치",
    emptyScenes: "표시할 장면이 없습니다. 영상과 검토 안내를 확인해 주세요.",
    noObservation: "관측 없음 (200ms 초과 공백)",
    gapSwitch: "수비 간격선",
    actualSwitch: "기준 전개 +1초 위치",
    legendOffense: "○ 공격",
    legendDefense: "× 수비",
    legendBall: "공",
    legendNoBall: "이 프레임 공 관측 없음",
    legendBallHidden: "공 위치 미채택 · 숨김",
    legendAttackMove: "공격 가정 이동",
    legendDefenseMove: "수비 가정 반응",
    legendAfterPos: "◯ 1초 뒤 위치",
    legendAssumedAfterPos: "◯ 가정 +1초 위치",
    legendActualAfterPos: "◇ 기준 전개 +1초 위치",
    replayAssume: "가정 다시 보기",
    replayAssumeTip: "가정 다시 보기 (Space)",
    pause: "일시정지",
    pauseTip: "일시정지 (Space)",
    play: "재생",
    playTip: "재생 (Space)",
    stepBack: "0.2초 뒤로",
    stepBackTip: "0.2초 뒤로 (←)",
    stepForward: "0.2초 앞으로",
    stepForwardTip: "0.2초 앞으로 (→)",
    timelineLabel: "타임라인 위치",
    speedLabel: (speed: number): string => `재생 속도 ${speed}배`,
    speedTip: "재생 속도 전환",
    previewDisconnected: "프리뷰 영상 미연결 · 타임라인으로 2D 코트 재생 중",
    videoDisconnected: "원본 영상 미연결 · 타임라인으로 2D 코트 재생 중",
    timeProgress: (cur: string, total: string): string => `현재 ${cur} / 전체 ${total}`,
    simpleHintCanAssume: "코트에서 동료를 누르면 패스, 골대를 누르면 슛을 가정합니다.",
    simpleHintBallMoving: "공이 이동 중이라 지금은 가정할 수 없습니다.",
    simpleActualLegend: "번호 원: 가정 이동 · ◯ 출발 위치 · ◇ 기준 전개 +1초 위치",
    simpleObservedCaption: "흰 원은 공격, ×는 수비입니다.",
    simpleAssumedCaption: {
      validated_model:
        "선수의 1초를 검증된 모델로 미리 계산한 가정입니다. 모델의 공 경로가 없는 구간에는 공을 표시하지 않습니다. 득점 확률이 아닙니다.",
      rule_based_rollout:
        "선수의 1초를 규칙으로 계산한 가정이며, 공은 이해를 돕는 그림입니다. 득점 확률이 아닙니다.",
    },
    experimentalTitle: "실험용 가정 경로입니다",
    experimentalDesc: (pathsVisible: boolean): string =>
      `기준 시점부터 1초 동안의 선수 이동만 보여 주며, 공의 궤적이나 득점 확률이 아닙니다.${
        pathsVisible ? "" : " 경로를 다시 보려면 ‘기준 시점’을 누르세요."
      }`,
    missingInFrame: (names: string): string => `현재 프레임 미관측: ${names}`,
    videoTitlePreview: "좌표 재구성 프리뷰",
    videoTitleOriginal: "원본 경기 영상",
    courtSyncTitle: "2D 코트 동기화",
    opennessNoMetricsTip: "간격 지표가 없는 프레임입니다",
  },
  metrics: {
    dataStatus: "데이터 상태",
    reviewCount: (value: string): string => `검토 ${value}`,
    sourceLabel: "출처",
    ballLabel: "공",
    observedFrames: "관측 프레임",
    reviewFrames: "검토 필요 프레임",
    whatIfTitle: "What-if 스페이싱 비교",
    whatIfAside: (time: string): string => `기준 ${time}`,
    whatIfAria: "What-if 스페이싱 비교",
    unitM: "단위 m",
    colBefore: "기준",
    colActual: "기준 전개 +1초",
    colAfter: {
      pass: "패스 +1초",
      drive: "돌파 +1초",
      shot: "슛 +1초",
    } as Record<PredictionAction, string>,
    attackWidth: "공격 폭",
    defenseWidth: "수비 폭",
    meanSpace: "평균 수비 여유",
    missingOption: (label: string): string => `${label} (누락)`,
    reviewBannerTitle: "검토가 필요한 장면입니다",
    reviewBannerFallback: "이 장면 또는 현재 프레임은 수동 검토가 필요합니다.",
    opennessTitle: "공격수별 수비 여유",
    noObs: "관측 없음",
    opennessRowAria: (player: string, defender: string): string =>
      `${player}, 최근접 수비수 ${defender}`,
    opennessRule: "선수별 기준: 여유 있음 ≥ 3.0 m · 보통 1.8–3.0 m · 막힘 < 1.8 m",
    noMetricsFrame: "간격 지표가 없는 프레임입니다.",
    spacingTitle: "공간 지표",
    spacingAside: "괄호는 직전 관측 대비",
    scenesTitle: "장면",
    sceneCount: (n: number): string => `${n}개`,
    noScenes: "검출된 장면이 없습니다.",
    needsReview: "검토 필요",
    ready: "열기 가능",
    trailPlayerLabel: "이동 궤적을 볼 선수",
    trailPlayerPlaceholder: "선수 선택",
    offenseSection: "공격",
    defenseSection: "수비",
    clearSelection: "선택 해제",
  },
  notes: {
    tacticalTitle: "전술 메모",
    coachTitle: "코치 메모",
    count: (n: number): string => `${n}개`,
    sandboxNotice:
      "직접 쓴 메모는 이 브라우저에서만 보이며 새로고침하면 사라집니다.",
    loginToSave: "로그인하고 내 영상에 저장하기",
    selectSceneFirst: "메모를 남길 장면을 먼저 선택해 주세요.",
    contentLabel: "메모 내용",
    placeholderDemo: "이 시점의 스페이싱이나 로테이션을 적어 보세요…",
    placeholderCoach: "현재 시점의 스페이싱, 로테이션, 개선 포인트를 기록하세요…",
    placeholderNoScene: "활성 장면이 없어 메모를 작성할 수 없습니다.",
    saving: "저장 중…",
    addLocal: "임시 메모 추가",
    saveNote: "메모 저장",
    empty:
      "저장된 메모가 없습니다. 타임라인에서 원하는 시점을 맞춰 메모를 남겨 보세요.",
    localTag: "임시",
    sampleTag: "예시",
    saveFailedHttp: (status: number): string => `메모 저장 실패 (HTTP ${status})`,
    saveFailedNetwork: "네트워크 오류로 메모를 저장하지 못했습니다.",
  },
  auth: {
    title: "코치 로그인",
    subtitle: "내 팀 경기 영상을 올리고 시점 메모를 저장할 수 있습니다.",
    missingFields: "이메일과 비밀번호를 모두 입력해 주세요.",
    invalidCredentials: "이메일 또는 비밀번호가 올바르지 않습니다.",
    networkError: "네트워크 오류로 로그인하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    returnNotice: "로그인하면 요청한 분석 작업으로 이동합니다.",
    emailLabel: "이메일",
    passwordLabel: "비밀번호",
    submit: "로그인",
    continueGuest: "로그인 없이 시작하기",
    modeSwitchAria: "로그인 또는 비로그인",
    tabLogin: "로그인",
    tabGuest: "비로그인",
    guestTitle: "로그인 없이 보는 중",
    guestSubtitle: "전술 데모는 모두 볼 수 있습니다.",
    canDoNowHeader: "지금 할 수 있는 것",
    canDoWatch: "가상 전술 장면 보기",
    canDoWhatIf: "패스·돌파·슛 가정해 보기",
    loginAddsHeader: "로그인하면 추가로",
    loginAddsUpload: "내 팀 경기 영상 분석",
    loginAddsNotes: "시점 메모 저장",
  },
  uploader: {
    title: "새 경기 클립 업로드",
    specHint: "MP4 (H.264), 최대 30초, 최대 100 MB, 고정 시점 클립",
    onlyMp4: "MP4 (H.264) 파일만 업로드할 수 있습니다.",
    unsupportedFormat: "지원하지 않는 파일 형식입니다. MP4 파일을 선택해 주세요.",
    tooLarge: "파일 크기가 100 MB를 초과합니다. 100 MB 이하의 MP4 파일을 선택해 주세요.",
    emptyFile: "빈 파일은 업로드할 수 없습니다.",
    err413: "파일 크기가 100 MB 제한을 초과했습니다 (413).",
    err415: "지원하지 않는 영상 형식입니다. MP4 (H.264) 파일을 사용해 주세요 (415).",
    err400: "업로드 요청을 처리할 수 없습니다. 클립 조건을 확인해 주세요 (400).",
    errHttp: (status: number): string => `업로드 중 오류가 발생했습니다 (HTTP ${status}).`,
    errNetwork: "네트워크 오류로 업로드에 실패했습니다. 잠시 후 다시 시도해 주세요.",
    changeFile: "변경",
    dropPrefix: "MP4 클립을 여기에 끌어다 놓거나 ",
    pickFile: "파일 선택",
    recommendHint: "고정 카메라 시점의 30초 이하 MP4 (H.264) 클립을 권장합니다.",
    clipTitleLabel: "클립 제목 (선택)",
    clipTitlePlaceholder: "클립 제목 (선택, 최대 120자)",
    uploading: "업로드 중…",
    startAnalysis: "분석 시작",
  },
  jobs: {
    loadError: "작업 목록을 불러오지 못했습니다.",
    networkError: "네트워크 오류로 작업 목록을 불러오지 못했습니다.",
    openDemoAria: (matchup: string, event: string): string =>
      `${matchup}, ${event} 데모 열기`,
    recentTitle: "최근 분석 작업",
    count: (n: number): string => `${n}건`,
    polling: "진행 중인 작업 상태를 자동 갱신 중…",
    loading: "분석 작업 목록을 불러오는 중…",
    emptyTitle: "아직 분석 작업이 없습니다.",
    emptyDesc: "위 영역에서 경기 클립(MP4)을 업로드해 첫 분석을 시작해 보세요.",
  },
  jobDetail: {
    loadJobHttp: (status: number): string =>
      `작업 정보를 불러오지 못했습니다 (HTTP ${status}).`,
    loadJobNetwork: "네트워크 오류로 작업 정보를 불러오지 못했습니다.",
    loadResultError: "분석 결과를 불러오지 못했습니다.",
    loadResultNetwork: "네트워크 오류로 분석 결과를 불러오지 못했습니다.",
    loadingJob: "분석 작업을 불러오는 중…",
    notFoundTitle: "분석 작업을 찾을 수 없거나 접근 권한이 없습니다",
    notFoundDesc: "삭제된 작업이거나 다른 계정에 속한 분석 작업일 수 있습니다.",
    backToJobs: "작업 목록으로 돌아가기",
    loadErrorTitle: "작업을 불러오지 못했습니다",
    backToJobsShort: "작업 목록으로",
    currentState: "현재 상태:",
    pendingHint:
      "영상 분석이 완료되면 자동으로 결과 화면이 열립니다. (2초마다 상태 확인 중)",
    failedTitle: "영상 분석에 실패했습니다",
    failedUnknown: "알 수 없는 오류로 분석을 완료하지 못했습니다.",
    errorCodeLabel: "오류 코드:",
    backToUpload: "목록으로 돌아가 다시 업로드",
    loadingResult: "분석 결과를 불러오는 중…",
  },
  time: {
    seconds: (s: string): string => `${s}초`,
  },
};

export type TranslationDict = typeof ko;
