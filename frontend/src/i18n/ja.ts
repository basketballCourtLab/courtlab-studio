import type { TranslationDict } from "./ko";

export const ja: TranslationDict = {
  meta: {
    title: "CourtLab — バスケットボール映像・2Dコート分析",
    description:
      "試合クリップをアップロードし、映像と2Dコート同期・スペーシング指標・コーチメモをひと画面で確認できます。",
    ogTitle: "CourtLab — バスケットボール映像・2Dコート分析",
    ogDescription:
      "試合映像と2Dコート同期、What-if比較、時点ごとのコーチメモをひと画面で確認します。",
  },
  app: {
    checkingSession: "セッションを確認中…",
  },
  header: {
    navLabel: "メインメニュー",
    homeAria: "CourtLab ホームへ",
    jobs: "分析一覧",
    toDark: "ダークモードに切替",
    toLight: "ライトモードに切替",
    darkMode: "ダークモード",
    lightMode: "ライトモード",
    login: "ログイン",
    logout: "ログアウト",
    language: "言語を選択",
    gameMode: "ゲームモード",
    detailedAnalysis: "詳細分析",
  },
  mode: {
    actual: "基準の展開",
    pass: "パス想定",
    drive: "ドライブ想定",
    shot: "シュート想定",
  },
  action: {
    pass: "パス",
    drive: "ドライブ",
    shot: "シュート",
  },
  space: {
    open: "余裕あり",
    moderate: "普通",
    tight: "密着",
  },
  jobState: {
    queued: "待機中",
    processing: "分析中",
    ready: "閲覧可",
    review_required: "要確認",
    failed: "エラー",
  },
  issue: {
    missing_players: {
      label: "選手の欠損",
      detail:
        "一部の選手が隠れたか未検出のため、間隔指標を算出していません。",
    },
    unstable_tracks: {
      label: "追跡が不安定",
      detail:
        "選手位置のぶれやID入れ替わりが生じる場合があります。元映像と併せて確認してください。",
    },
    uncalibrated: {
      label: "コート補正が必要",
      detail:
        "カメラ角度やコート基準線が十分に一致しておらず、実際の距離と差が出る場合があります。",
    },
    quality_unreviewed: {
      label: "品質未確認",
      detail: "自動分析結果の品質確認がまだ完了していません。",
    },
  },
  source: {
    nba_sportvu_demo: {
      label: "NBA SportVU 実測",
      caveat:
        "選手とボールはSportVUの実測座標です。映像はこの座標から作成したプレビューであり、中継映像ではありません。",
    },
    user_video: {
      label: "アップロード分析 · WM-09",
      caveat:
        "自動追跡の結果です。選手の欠損や番号入れ替わりがあるため、元映像と併せて確認してください。",
    },
    synthetic: {
      label: "合成サンプル",
      caveat: "機能確認用の合成データであり、実際の試合ではありません。",
    },
    open_dataset_demo: {
      label: "公開データセットデモ",
      caveat: "公開データセットによるデモです。元データと併せて確認してください。",
    },
    fictional_curated_demo: {
      label: "架空シナリオ · ルールベースの例",
      caveat: "チーム、選手、動きはすべて創作した架空のシーンであり、実際の試合ではありません。",
    },
  },
  ball: {
    verified: "ボール位置を表示",
    unverified_hidden: "WM-09 基準未採用 · 非表示",
    not_available: "ボール情報なし",
  },
  compare: {
    sourceBadge: {
      validated_model: "検証済みモデル",
      rule_based_rollout: "ルールベース計算",
    },
    title: "1秒後、守備との距離は？",
    from: (time: string): string => `基準 ${time}`,
    plusOneSec: "(+1.0秒)",
    groupAria: "1秒後の結果を比較",
    widest: "最も余裕",
    mostOpen: (player: string, dist: string): string =>
      `最も余裕のある選手: ${player} · ${dist}`,
    receiver: (name: string): string => `受け手: ${name}`,
    realAlso: (actionLabel: string): string =>
      `基準の展開の選択も${actionLabel} · 計算による想定`,
    disclaimer:
      "守備との距離でスペースを比べたもので、得点確率や「正解」ではありません。攻撃5人の最も近い守備者との平均距離：余裕あり ≥ 2.7 m · 普通 2.0–2.7 m · 密着 < 2.0 m（想定の動きは実験的シナリオです）",
    deltaNone: "比較できる基準の展開なし",
    deltaActual: (signedM: string): string => `開始時比 ${signedM} m`,
    deltaSimilar: "基準の展開とほぼ同じ",
    deltaMore: (m: string): string => `基準の展開より +${m} m 広い`,
    deltaLess: (m: string): string => `基準の展開より ${m} m 近い`,
    headlineNone: "1秒後を比較できる記録がありません。",
    quoteName: (name: string): string => `「${name}」`,
    joinNames: (names: string[]): string => names.join(""),
    headlineLead: (n: number, names: string, mean: string, st: string): string =>
      `${n}通りのうち、1秒後に守備との距離が最も広いのは${names}です（平均 ${mean} · ${st}）。`,
    headlineSimilar: (real: string, st: string): string =>
      `基準の展開の1秒後（${real} · ${st}）とほぼ同じです。`,
    headlineMore: (real: string, st: string, gap: string): string =>
      `基準の展開の1秒後（${real} · ${st}）より ${gap} m 広くなります。`,
  },
  question: {
    pass: (actor: string, receiver: string): string =>
      `もし${actor}が${receiver}にパスしていたら？`,
    /** The receiver is not known. */
    passUnknown: (actor: string): string => `もし${actor}がパスしていたら？`,
    drive: (actor: string): string => `もし${actor}がドライブしていたら？`,
    shot: (actor: string): string => `もし${actor}がシュートしていたら？`,
    demo: {
      "curated-pick-and-roll": "もしソルベインがドライブせずパスしていたら？",
      "curated-weakside-kickout": "もしノバリンが逆サイドのウイングにパスせずドライブしていたら？",
      "curated-transition-split": "もしベクスリーがプルアップ3Pを打たずパスしていたら？",
      "nba-2015-xmas-cle-gsw": "もしレブロンがドライブせずパスしていたら？",
      "nba-2016-gsw-cle": "もしバーンズに展開せずドライブしていたら？",
      "nba-2015-xmas-sas-hou": "もし逆サイドのグリーンに渡さずドライブしていたら？",
      "nba-2015-xmas-lac-lal": "もしコービーがナンスに渡さず自らシュートしていたら？",
    },
  },
  landing: {
    demoTabsAria: "デモ試合を選択",
    demoTitle: "戦術 What-if デモ",
    loginAsideAria: "ログイン",
    loadError: "デモを読み込めませんでした。",
    retry: "再試行",
    emptyDemos: "現在閲覧できるデモがありません。",
    notFoundTitle: "デモが見つかりません。",
    notFoundDesc: "上から別の試合を選んでください。",
    loadingDemo: "デモを読み込み中…",
    openedAnnouncement: (matchup: string): string => `${matchup}のデモを開きました。`,
    watchFromStart: "最初から再生 (0:00.0)",
    compareHere: "この瞬間で比較",
    toRecommended: "注目シーンへ",
  },
  game: {
    title: "What-if バスケ判断ゲーム",
    subtitle: "シーンを見て判断の瞬間で止め、パス・ドライブ・シュートを選んで2つのコートですぐに比べてみましょう。",
    progress: (done: number, total: number): string =>
      `${done} / ${total} 完了`,
    play: "プレイ",
    playedBadge: "完了",
    sceneContext: {
      "curated-pick-and-roll": {
        badge: "ピック＆ロール",
        title: "ハイピック＆ロール",
        situation: "トップでスクリーンを受けた直後、守備が寄る前の選択の瞬間",
      },
      "curated-weakside-kickout": {
        badge: "ペイントアタック",
        title: "内側に寄るディフェンス",
        situation: "ペイントへ仕掛け、ディフェンスが内側に寄った瞬間。次の一手を選んでください",
      },
      "curated-transition-split": {
        badge: "アーリーオフェンス",
        title: "セカンダリーブレイク",
        situation: "守備が整う前にトップへ到達した瞬間、素早く判断しましょう",
      },
    },
    watchStatus: "シーンを再生中… 判断の瞬間で自動的に止まります",
    watchReplaying: "直前の場面をもう一度再生中…",
    ballHandler: (name: string): string =>
      `ボールハンドラー · ${name}`,
    decisionPrompt: "あなたならどうしますか？",
    decisionHint: "コート上の味方の番号を押して、パス相手を選ぶこともできます。",
    replaySetup: "直前の場面をもう一度見る",
    backToScenes: "シーン一覧",
    action: {
      pass: "パス",
      drive: "ドライブ",
      shot: "シュート",
    },
    passTargetLabel: "パスする味方を選択",
    choosePass: (name: string): string =>
      `${name}にパス`,
    leftCourtTitle: "基準の展開",
    rightCourtTitle: "自分が選んだ展開",
    rightCourtWithAction: (actionLabel: string): string =>
      `自分が選んだ展開 · ${actionLabel}`,
    rightCourtPassTo: (receiverName: string): string =>
      `自分が選んだ展開 · ${receiverName}にパス`,
    referenceLabelFictional: "基準の展開（架空の例）",
    referenceLabelObserved: "基準の展開（観測データ）",
    alternativeLabelRule: "仮想の展開（ルールベース）",
    alternativeLabelModel: "仮想の展開（検証済みモデル）",
    replayBoth: "同時にもう一度再生",
    switchChoiceLabel: "別の選択とすぐ比較",
    tryAnother: "別の選択を試す",
    nextScene: "次のシーン",
    viewDetailedAnalysis: "詳細分析を見る",
    allScenesDoneTitle: "すべてのシーンをプレイしました",
    allScenesDoneDesc: "別の選択をもう一度比べるか、詳細分析でコートの指標を詳しく確認してみましょう。",
    playAgain: "最初からもう一度プレイ",
    explainTitle: "注目ポイント",
    explainFootnote: "成功確率や正解を断定するものではありません。データで確認できた位置と距離のみを表示します。",
    noBallPathNote: "この選択にはボールの軌跡データがないため、選手の動きのみを表示します。",
    shotZone: {
      paint: "ペイントエリア",
      midrange: "ミドルレンジ",
      corner_three: "コーナー3P",
      wing_three: "ウイング3P",
      top_three: "トップ3P",
    },
    obsPassReceiverGap: (name: string, afterM: string, deltaText: string): string =>
      `1秒後、${name}と最も近い守備者との距離は${afterM}です（${deltaText}）。`,
    obsPassLane: (clearanceM: string): string =>
      `判断の瞬間、パスコースと最も近い守備者との距離は${clearanceM}です。`,
    obsDriveHandlerGap: (name: string, afterM: string, deltaText: string): string =>
      `ドライブ開始から1秒後、${name}と最も近い守備者との距離は${afterM}です（${deltaText}）。`,
    obsDriveSpace: (spaceM: string | null, rimGainM: string | null): string => {
      const space =
        spaceM === null
          ? "ドライブ方向の前方に立ちはだかる守備者が少なく、リングへのスペースが空いています。"
          : `判断の瞬間、リングへのドライブコースと最も近い守備者との距離は${spaceM}です。`;
      return rimGainM === null ? space : `${space}1秒間でリングに${rimGainM}近づきます。`;
    },
    obsShotContest: (name: string, beforeM: string, afterM: string): string =>
      `${name}と最も近い守備者との距離は、判断の瞬間が${beforeM}、1秒後が${afterM}です。`,
    obsShotLocation: (zone: string, rimDistM: string): string =>
      `シュート位置は${zone}、リングまでの距離は${rimDistM}です。`,
    obsRefComparison: (refM: string): string =>
      `基準の展開の1秒後の間隔: ${refM}`,
    obsDeltaWider: (m: string): string =>
      `開始時より +${m} 広い`,
    obsDeltaTighter: (m: string): string =>
      `開始時より -${m} 狭い`,
    obsDeltaSimilar: "開始時とほぼ同じ間隔",
    contrastFocusGap: (name: string): string => `${name}の最近接守備距離`,
    contrastRefAtOneSec: "基準の展開 (+1.0秒)",
    contrastChosenAtOneSec: "選択した展開 (+1.0秒)",
    contrastStartToEnd: (beforeM: string, afterM: string): string =>
      `判断時 ${beforeM} → 1秒後 ${afterM}`,
    contrastVsRefWider: (m: string): string => `基準より +${m} 広い`,
    contrastVsRefTighter: (m: string): string => `基準より ${m} 狭い`,
    contrastVsRefSimilar: "基準とほぼ同じ間隔",
    metricPassLane: "パスコース守備距離",
    metricDriveSpace: "ドライブ経路守備距離",
    metricDriveOpen: "前方の守備が少なくオープン",
    metricRimGain: "1秒のリング方向前進",
    metricShotZone: "シュート位置",
    metricRimDist: "リングまでの距離",
  },
  stage: {
    keyResult: (
      name: string,
      dir: "farther" | "closer" | "same",
      size: string
    ): { lead: string; strong: string } => ({
      lead: `1秒後、${name}と最も近い守備者の距離は`,
      strong:
        dir === "same"
          ? "変わりません"
          : dir === "farther"
            ? `${size} m 広がります`
            : `${size} m 縮まります`,
    }),
    keyResultDetail: (
      from: string,
      beforeSt: string,
      to: string,
      afterSt: string
    ): string => `${from} m（${beforeSt}） → ${to} m（${afterSt}）`,
    keyResultActual: (actual: string, st: string): string =>
      ` · 基準の展開は ${actual} m（${st}）`,
    returnedActual: "基準の展開の表示に戻りました。",
    showingMode: (actionLabel: string): string => `${actionLabel}想定の軌跡を表示します。`,
    anchorBtn: (time: string): string => `基準 ${time}`,
    fromStartBtn: "最初から (0:00.0)",
    courtAria: "2Dバスケットボールコート選手位置",
    hoopAria: "リング（シュート想定）",
    passRole: "パス想定",
    offense: "オフェンス",
    defense: "ディフェンス",
    ballAssumedAria: "ボール位置（想定）",
    ballAria: "ボール位置",
    emptyScenes: "表示できるシーンがありません。映像と確認案内をご確認ください。",
    noObservation: "観測なし（200ms超の空白）",
    gapSwitch: "守備間隔ライン",
    actualSwitch: "基準の展開 +1秒位置",
    legendOffense: "○ オフェンス",
    legendDefense: "× ディフェンス",
    legendBall: "ボール",
    legendNoBall: "このフレームはボール未観測",
    legendBallHidden: "ボール位置未採用 · 非表示",
    legendAttackMove: "攻撃の想定移動",
    legendDefenseMove: "守備の想定反応",
    legendAfterPos: "◯ 1秒後の位置",
    legendAssumedAfterPos: "◯ 想定 +1秒",
    legendActualAfterPos: "◇ 基準の展開 +1秒",
    replayAssume: "想定を再生",
    replayAssumeTip: "想定を再生 (Space)",
    pause: "一時停止",
    pauseTip: "一時停止 (Space)",
    play: "再生",
    playTip: "再生 (Space)",
    stepBack: "0.2秒戻る",
    stepBackTip: "0.2秒戻る (←)",
    stepForward: "0.2秒進む",
    stepForwardTip: "0.2秒進む (→)",
    timelineLabel: "タイムライン位置",
    speedLabel: (speed: number): string => `再生速度 ${speed}倍`,
    speedTip: "再生速度を切替",
    previewDisconnected: "プレビュー映像未接続 · タイムラインで2Dコート再生中",
    videoDisconnected: "元映像未接続 · タイムラインで2Dコート再生中",
    timeProgress: (cur: string, total: string): string => `${cur} / ${total}`,
    simpleHintCanAssume:
      "コート上の味方を押すとパス、リングを押すとシュートを想定します。",
    simpleHintBallMoving: "ボール移動中のため、この瞬間は想定できません。",
    simpleActualLegend: "番号円: 想定移動 · ◯ 開始位置 · ◇ 基準の展開 +1秒位置",
    simpleObservedCaption: "白い円はオフェンス、×はディフェンスです。",
    simpleAssumedCaption: {
      validated_model:
        "選手の1秒間の動きを検証済みモデルで事前計算した想定です。モデルのボール位置がない区間では、ボールを表示しません。得点確率ではありません。",
      rule_based_rollout:
        "選手の1秒間の動きをルールで計算した想定です。ボールは説明用のイメージで、得点確率ではありません。",
    },
    experimentalTitle: "実験用の想定軌跡です",
    experimentalDesc: (pathsVisible: boolean): string =>
      `基準時点から1秒間の選手移動のみを示しており、ボール軌道や得点確率ではありません。${
        pathsVisible ? "" : " 軌跡を再び見るには「基準」を押してください。"
      }`,
    missingInFrame: (names: string): string => `このフレームで未観測: ${names}`,
    videoTitlePreview: "座標再構成プレビュー",
    videoTitleOriginal: "元の試合映像",
    courtSyncTitle: "2Dコート同期",
    opennessNoMetricsTip: "このフレームには間隔指標がありません",
  },
  metrics: {
    dataStatus: "データ状態",
    reviewCount: (value: string): string => `要確認 ${value}`,
    sourceLabel: "出典",
    ballLabel: "ボール",
    observedFrames: "観測フレーム",
    reviewFrames: "要確認フレーム",
    whatIfTitle: "What-if スペース比較",
    whatIfAside: (time: string): string => `基準 ${time}`,
    whatIfAria: "What-if スペース比較",
    unitM: "単位 m",
    colBefore: "基準",
    colActual: "基準の展開 +1秒",
    colAfter: {
      pass: "パス +1秒",
      drive: "突破 +1秒",
      shot: "シュート +1秒",
    },
    attackWidth: "攻撃の幅",
    defenseWidth: "守備の幅",
    meanSpace: "平均スペース",
    missingOption: (label: string): string => `${label}（欠損）`,
    reviewBannerTitle: "確認が必要なシーンです",
    reviewBannerFallback: "このシーンまたはフレームは手動確認が必要です。",
    opennessTitle: "攻撃選手ごとの守備余裕",
    noObs: "観測なし",
    opennessRowAria: (player: string, defender: string): string =>
      `${player}、最も近い守備者 ${defender}`,
    opennessRule: "選手別基準：余裕あり ≥ 3.0 m · 普通 1.8–3.0 m · 密着 < 1.8 m",
    noMetricsFrame: "このフレームには間隔指標がありません。",
    spacingTitle: "スペース指標",
    spacingAside: "括弧内は直前観測との差",
    scenesTitle: "シーン",
    sceneCount: (n: number): string => `${n}件`,
    noScenes: "検出されたシーンがありません。",
    needsReview: "要確認",
    ready: "閲覧可",
    trailPlayerLabel: "移動軌跡を見る選手",
    trailPlayerPlaceholder: "選手を選択",
    offenseSection: "オフェンス",
    defenseSection: "ディフェンス",
    clearSelection: "選択解除",
  },
  notes: {
    tacticalTitle: "戦術メモ",
    coachTitle: "コーチメモ",
    count: (n: number): string => `${n}件`,
    sandboxNotice:
      "ここに書いたメモはこのブラウザ内のみに保持され、再読み込みすると消えます。",
    loginToSave: "ログインして自分の映像に保存する",
    selectSceneFirst: "メモを残すシーンを先に選択してください。",
    contentLabel: "メモ内容",
    placeholderDemo: "この時点のスペースやローテーションをメモ…",
    placeholderCoach: "この時点のスペース、ローテーション、改善点を記録…",
    placeholderNoScene: "有効なシーンがないためメモを作成できません。",
    saving: "保存中…",
    addLocal: "一時メモを追加",
    saveNote: "メモを保存",
    empty: "保存されたメモはありません。タイムラインで時点を合わせて残してください。",
    localTag: "一時",
    sampleTag: "サンプル",
    saveFailedHttp: (status: number): string => `メモの保存に失敗しました (HTTP ${status})`,
    saveFailedNetwork: "ネットワークエラーでメモを保存できませんでした。",
  },
  auth: {
    title: "コーチログイン",
    subtitle: "チームの試合映像をアップロードし、時点メモを保存できます。",
    missingFields: "メールアドレスとパスワードを入力してください。",
    invalidCredentials: "メールアドレスまたはパスワードが正しくありません。",
    networkError: "ネットワークエラーでログインできませんでした。再度お試しください。",
    returnNotice: "ログイン後、リクエストされた分析画面へ移動します。",
    emailLabel: "メールアドレス",
    passwordLabel: "パスワード",
    submit: "ログイン",
    continueGuest: "ログインせずに見る",
    modeSwitchAria: "ログインまたはゲスト",
    tabLogin: "ログイン",
    tabGuest: "ゲスト",
    guestTitle: "ゲスト表示中",
    guestSubtitle: "戦術デモはすべて閲覧できます。",
    canDoNowHeader: "今できること",
    canDoWatch: "架空の戦術シーンを見る",
    canDoWhatIf: "パス・ドライブ・シュートを想定する",
    loginAddsHeader: "ログインするとさらに",
    loginAddsUpload: "自チームの試合映像を分析",
    loginAddsNotes: "時点メモを保存",
  },
  uploader: {
    title: "新しい試合クリップをアップロード",
    specHint: "MP4 (H.264)、最大30秒、最大100 MB、固定カメラ推奨",
    onlyMp4: "MP4 (H.264) ファイルのみアップロードできます。",
    unsupportedFormat: "非対応のファイル形式です。MP4ファイルを選択してください。",
    tooLarge: "ファイルサイズが100 MBを超えています。100 MB以下のMP4を選択してください。",
    emptyFile: "空のファイルはアップロードできません。",
    err413: "ファイルサイズが100 MBの上限を超えています (413)。",
    err415: "非対応の映像形式です。MP4 (H.264) をご使用ください (415)。",
    err400: "アップロードを処理できませんでした。条件を確認してください (400)。",
    errHttp: (status: number): string => `アップロード中にエラーが発生しました (HTTP ${status})。`,
    errNetwork: "ネットワークエラーでアップロードに失敗しました。再度お試しください。",
    changeFile: "変更",
    dropPrefix: "MP4クリップをここにドラッグ＆ドロップ、または ",
    pickFile: "ファイルを選択",
    recommendHint: "固定カメラ視点・30秒以内のMP4 (H.264) クリップを推奨します。",
    clipTitleLabel: "クリップタイトル（任意）",
    clipTitlePlaceholder: "クリップタイトル（任意、最大120文字）",
    uploading: "アップロード中…",
    startAnalysis: "分析を開始",
  },
  jobs: {
    loadError: "分析一覧を読み込めませんでした。",
    networkError: "ネットワークエラーで分析一覧を読み込めませんでした。",
    openDemoAria: (matchup: string, event: string): string =>
      `${matchup}、${event}のデモを開く`,
    recentTitle: "最近の分析",
    count: (n: number): string => `${n}件`,
    polling: "進行中の分析を自動更新中…",
    loading: "分析一覧を読み込み中…",
    emptyTitle: "分析データはまだありません。",
    emptyDesc: "上から試合クリップ（MP4）をアップロードして分析を始めてください。",
  },
  jobDetail: {
    loadJobHttp: (status: number): string =>
      `分析情報を読み込めませんでした (HTTP ${status})。`,
    loadJobNetwork: "ネットワークエラーで分析情報を読み込めませんでした。",
    loadResultError: "分析結果を読み込めませんでした。",
    loadResultNetwork: "ネットワークエラーで分析結果を読み込めませんでした。",
    loadingJob: "分析を読み込み中…",
    notFoundTitle: "分析が見つからないかアクセス権がありません",
    notFoundDesc: "削除されたか、別アカウントの分析である可能性があります。",
    backToJobs: "分析一覧へ戻る",
    loadErrorTitle: "分析を読み込めませんでした",
    backToJobsShort: "分析一覧",
    currentState: "状態:",
    pendingHint: "分析が完了すると結果画面が自動で開きます（2秒ごとに確認中）。",
    failedTitle: "映像の分析に失敗しました",
    failedUnknown: "予期しないエラーで分析を完了できませんでした。",
    errorCodeLabel: "エラーコード:",
    backToUpload: "一覧へ戻って再アップロード",
    loadingResult: "分析結果を読み込み中…",
  },
  time: {
    seconds: (s: string): string => `${s}秒`,
  },
};
