import type { Locale } from "../i18n/locale";
import type { DemoSummary, Note } from "../types/api";

type NonKoLocale = Exclude<Locale, "ko">;
type LocalizedRecord = Record<NonKoLocale, string>;

const SERVER_STRINGS: Record<string, LocalizedRecord> = {
  "합성 농구 예시": {
    en: "Synthetic basketball sample",
    es: "Ejemplo sintético de baloncesto",
    ja: "合成バスケットボールサンプル",
    zh: "合成篮球示例",
  },
  "업로드 클립": {
    en: "Uploaded clip",
    es: "Clip subido",
    ja: "アップロードクリップ",
    zh: "上传片段",
  },
  "팀 간격 비교": {
    en: "Team spacing comparison",
    es: "Comparación de espacios",
    ja: "チーム間隔の比較",
    zh: "球队间距对比",
  },
  "수비 선수 가림": {
    en: "Defender occluded",
    es: "Defensor tapado",
    ja: "守備選手の遮蔽",
    zh: "防守球员被遮挡",
  },
  "공격 전개 · 간격 확인": {
    en: "Offense develops · Spacing check",
    es: "Ataque en curso · Espacios",
    ja: "攻撃展開 · 間隔確認",
    zh: "进攻展开 · 间距检查",
  },
  "후반 구간 · 일부 선수 가림": {
    en: "Late segment · Some players occluded",
    es: "Tramo final · Jugadores tapados",
    ja: "後半部分 · 一部選手の遮蔽",
    zh: "后段 · 部分球员被遮挡",
  },
  "가상 시나리오 · 하이 픽앤롤": {
    en: "Fictional scenario · High pick-and-roll",
    es: "Escenario ficticio · Bloqueo directo alto",
    ja: "架空シナリオ · ハイピック＆ロール",
    zh: "虚构情景 · 高位挡拆",
  },
  "가상 시나리오 · 약측 킥아웃": {
    en: "Fictional scenario · Weak-side kick-out",
    es: "Escenario ficticio · Descarga al lado débil",
    ja: "架空シナリオ · 逆サイドへのキックアウト",
    zh: "虚构情景 · 弱侧分球",
  },
  "가상 시나리오 · 세컨더리 브레이크": {
    en: "Fictional scenario · Secondary break",
    es: "Escenario ficticio · Contraataque secundario",
    ja: "架空シナリオ · セカンダリーブレイク",
    zh: "虚构情景 · 二次快攻",
  },
  "하이 픽앤롤 세팅": {
    en: "High pick-and-roll setup",
    es: "Preparación del bloqueo directo alto",
    ja: "ハイピック＆ロールのセット",
    zh: "高位挡拆落位",
  },
  "스크린 이후 선택 · 돌파": {
    en: "Decision off the screen · Drive",
    es: "Decisión tras el bloqueo · Penetración",
    ja: "スクリーン後の選択 · ドライブ",
    zh: "掩护后的选择 · 突破",
  },
  "윙 진입 · 간격 만들기": {
    en: "Wing entry · Creating space",
    es: "Entrada por el ala · Crear espacios",
    ja: "ウイング進入 · スペース作り",
    zh: "侧翼进入 · 拉开空间",
  },
  "페인트 터치 · 약측 패스": {
    en: "Paint touch · Weak-side pass",
    es: "Balón en la pintura · Pase al lado débil",
    ja: "ペイントタッチ · 逆サイドへのパス",
    zh: "攻入油漆区 · 弱侧传球",
  },
  "속공 전개 · 레인 채우기": {
    en: "Fast break · Filling the lanes",
    es: "Contraataque · Ocupar las calles",
    ja: "速攻展開 · レーンを埋める",
    zh: "快攻推进 · 填充通道",
  },
  "얼리 오펜스 · 풀업 3점": {
    en: "Early offense · Pull-up three",
    es: "Ataque rápido · Triple tras bote",
    ja: "アーリーオフェンス · プルアップ3P",
    zh: "早攻 · 急停三分",
  },
  "톱에서 스크린을 받은 솔베인. 직접 돌파하는 대신 약측 코너로 킥아웃하거나 풀업 점퍼를 던졌다면?": {
    en: "Solvane comes off a screen at the top. What if, instead of driving, they had kicked out to the weak-side corner or pulled up for a jumper?",
    es: "Solvane sale de un bloqueo en la cabecera. ¿Y si, en vez de penetrar, hubiera descargado a la esquina débil o lanzado tras bote?",
    ja: "トップでスクリーンを受けたソルベイン。ドライブの代わりに逆サイドのコーナーへキックアウトするか、プルアップジャンパーを打っていたら？",
    zh: "索尔文在弧顶借掩护。如果不突破，而是分球到弱侧底角或急停跳投，会怎样？",
  },
  "페인트를 건드린 노바린에게 수비가 몰린 순간. 반대편 윙 패스 대신 베이스라인 돌파나 점퍼를 택했다면?": {
    en: "The defense collapses on Novarin in the paint. What if, instead of passing to the far wing, they had driven the baseline or taken a jumper?",
    es: "La defensa se cierra sobre Novarin en la pintura. ¿Y si, en vez de pasar al ala opuesta, hubiera penetrado por línea de fondo o tirado?",
    ja: "ペイントに入ったノバリンに守備が集まった瞬間。逆サイドのウイングへのパスではなく、ベースラインドライブやジャンパーを選んでいたら？",
    zh: "诺瓦林攻入油漆区，防守随之收缩。如果不传给另一侧侧翼，而是沿底线突破或跳投，会怎样？",
  },
  "수비가 자리를 잡기 전 톱에 도착한 벡슬리. 풀업 3점 대신 윙 패스나 레인 돌파를 선택했다면?": {
    en: "Vexley reaches the top before the defense is set. What if, instead of a pull-up three, they had passed to the wing or driven the lane?",
    es: "Vexley llega a la cabecera antes de que la defensa se coloque. ¿Y si, en vez del triple tras bote, hubiera pasado al ala o penetrado por el carril?",
    ja: "守備が整う前にトップへ到達したベクスリー。プルアップ3Pの代わりにウイングへのパスやレーンへのドライブを選んでいたら？",
    zh: "维克斯利在防守落位前抵达弧顶。如果不急停投三分，而是传给侧翼或突入内线，会怎样？",
  },
  "팀, 선수, 움직임을 모두 직접 창작한 가상 장면입니다. 실제 경기 영상이나 실측 트래킹 데이터가 아닙니다. What-if 경로는 미리 계산한 규칙 기반 롤아웃이며, 학습된 모델의 예측이 아닙니다.": {
    en: "This is a fictional scene: the teams, players and movements are all original creations. It is not real game footage or measured tracking data. What-if paths are precomputed rule-based rollouts, not predictions from a trained model.",
    es: "Es una escena ficticia: los equipos, jugadores y movimientos son creaciones originales. No son imágenes de un partido real ni datos de seguimiento medidos. Las rutas What-if son simulaciones por reglas precalculadas, no predicciones de un modelo entrenado.",
    ja: "チーム、選手、動きをすべて独自に創作した架空のシーンです。実際の試合映像や実測トラッキングデータではありません。What-ifの軌跡は事前計算したルールベースの結果であり、学習済みモデルの予測ではありません。",
    zh: "这是虚构场景，球队、球员和跑动均为原创，并非真实比赛画面或实测追踪数据。What-if 路线是预先计算的规则推演，并非训练模型的预测。",
  },
  "2015 크리스마스 · CLE @ GSW": {
    en: "Christmas 2015 · CLE @ GSW",
    es: "Navidad 2015 · CLE @ GSW",
    ja: "2015年クリスマス · CLE @ GSW",
    zh: "2015圣诞大战 · CLE @ GSW",
  },
  "2015 크리스마스 · SAS @ HOU": {
    en: "Christmas 2015 · SAS @ HOU",
    es: "Navidad 2015 · SAS @ HOU",
    ja: "2015年クリスマス · SAS @ HOU",
    zh: "2015圣诞大战 · SAS @ HOU",
  },
  "73승 워리어스 원정 · GSW @ CLE": {
    en: "73-win Warriors on the road · GSW @ CLE",
    es: "Warriors de las 73 victorias, de visita · GSW @ CLE",
    ja: "73勝ウォリアーズの遠征 · GSW @ CLE",
    zh: "73胜勇士客场 · GSW @ CLE",
  },
  "코비 마지막 크리스마스 · LAC @ LAL": {
    en: "Kobe's last Christmas game · LAC @ LAL",
    es: "Última Navidad de Kobe · LAC @ LAL",
    ja: "コービー最後のクリスマス · LAC @ LAL",
    zh: "科比最后的圣诞大战 · LAC @ LAL",
  },
  "하프코트 진입 · 르브론 탑 아이솔레이션": {
    en: "Half-court entry · LeBron top isolation",
    es: "Entrada a media pista · Aclarado de LeBron",
    ja: "ハーフコート進入 · レブロンのトップ1対1",
    zh: "进入半场 · 勒布朗弧顶单打",
  },
  "커리 스위치 공략 · 르브론 드라이브": {
    en: "Attacking Curry switch · LeBron drive",
    es: "Ataque al cambio con Curry · Penetración de LeBron",
    ja: "カリーのスイッチ攻略 · レブロンのドライブ",
    zh: "针对库里换防 · 勒布朗突破",
  },
  "코비 코너 캐치 · 사이드 전개": {
    en: "Kobe corner catch · Side action",
    es: "Recepción de Kobe en esquina · Juego lateral",
    ja: "コービーのコーナーキャッチ · サイド展開",
    zh: "科比底角接球 · 边路展开",
  },
  "코비 중앙 공략 · 낸스 킥아웃": {
    en: "Kobe middle attack · Kick-out to Nance",
    es: "Ataque central de Kobe · Descarga a Nance",
    ja: "コービーの中央攻略 · ナンスへのキックアウト",
    zh: "科比中路突破 · 分球南斯",
  },
  "하이 세트 · 파커-던컨 연계": {
    en: "High set · Parker–Duncan action",
    es: "Sistema alto · Conexión Parker–Duncan",
    ja: "ハイセット · パーカーとダンカンの連携",
    zh: "高位战术 · 帕克-邓肯配合",
  },
  "약측 전환 · 그린 윙 슛": {
    en: "Weak-side swing · Green wing jumper",
    es: "Cambio al lado débil · Tiro de Green en ala",
    ja: "逆サイド展開 · グリーンのウイングシュート",
    zh: "转移弱侧 · 格林侧翼投篮",
  },
  "전개 · 그린-커리 연계": {
    en: "Setup · Green–Curry action",
    es: "Inicio · Conexión Green–Curry",
    ja: "展開 · グリーンとカリーの連携",
    zh: "战术展开 · 格林-库里配合",
  },
  "약측 전환 · 반스 코너 슛": {
    en: "Weak-side swing · Barnes corner shot",
    es: "Cambio al lado débil · Tiro de Barnes en esquina",
    ja: "逆サイド展開 · バーンズのコーナーシュート",
    zh: "转移弱侧 · 巴恩斯底角投篮",
  },
  "WM-09 평가 기준에 따라 서비스 기본값을 유지합니다. 가림 구간은 검토 필요로 표시되며 미검증 공 위치는 숨깁니다.":
    {
      en: "Service defaults are retained per WM-09 evaluation. Occluded segments are marked for review, and unverified ball positions are hidden.",
      es: "Se mantienen los valores predeterminados según WM-09. Los tramos tapados se marcan para revisar y el balón sin verificar se oculta.",
      ja: "WM-09の評価基準に従いサービス既定値を維持します。遮蔽区間は要確認と表示し、未検証のボール位置は非表示にします。",
      zh: "依据 WM-09 评估标准保持默认配置。遮挡片段标记为需复核，未验证的球位置保持隐藏。",
    },
  "선수와 공은 SportVU 실측 좌표입니다. 영상은 이 좌표로 만든 프리뷰이며 중계 화면이 아닙니다. What-if 경로는 실측 위치와 속도에서 출발한 규칙 기반 가상 시나리오입니다.":
    {
      en: "Player and ball coordinates are measured SportVU data. The video is a preview rendered from these coordinates, not broadcast footage. What-if paths are rule-based hypothetical scenarios starting from measured positions and velocities.",
      es: "Las posiciones de jugadores y balón son datos reales de SportVU. El vídeo es una vista previa generada a partir de estas coordenadas, no retransmisión. Las rutas What-if son escenarios hipotéticos basados en reglas a partir de posiciones y velocidades medidas.",
      ja: "選手とボールはSportVUの実測座標です。映像はこの座標から作成したプレビューであり、中継画面ではありません。What-ifの軌跡は実測の位置と速度から出発したルールに基づく仮想シナリオです。",
      zh: "球员与球均为 SportVU 实测坐标。视频基于该坐标生成预览，并非转播画面。What-if 路线是从实测位置与速度出发的基于规则的假设情景。",
    },
  "선수와 공은 SportVU 실측 좌표입니다. 영상은 이 좌표로 만든 프리뷰이며 중계 화면이 아닙니다.":
    {
      en: "Player and ball coordinates are measured SportVU data. The video is a preview rendered from these coordinates, not broadcast footage.",
      es: "Las posiciones de jugadores y balón son datos reales de SportVU. El vídeo es una vista previa generada a partir de estas coordenadas, no retransmisión.",
      ja: "選手とボールはSportVUの実測座標です。映像はこの座標から作成したプレビューであり、中継画面ではありません。",
      zh: "球员与球均为 SportVU 实测坐标。视频基于该坐标生成预览，并非转播画面。",
    },
};

const ERROR_MESSAGES: Record<string, LocalizedRecord> = {
  "로그인이 필요합니다.": {
    en: "Please log in to continue.",
    es: "Inicia sesión para continuar.",
    ja: "ログインが必要です。",
    zh: "请先登录。",
  },
  "이메일 또는 비밀번호가 올바르지 않습니다.": {
    en: "Incorrect email or password.",
    es: "Correo electrónico o contraseña incorrectos.",
    ja: "メールアドレスまたはパスワードが正しくありません。",
    zh: "邮箱或密码不正确。",
  },
  "요청 형식을 확인해 주세요.": {
    en: "Please check the request format.",
    es: "Comprueba el formato de la solicitud.",
    ja: "リクエスト形式を確認してください。",
    zh: "请检查请求格式。",
  },
  "서버 오류가 발생했습니다.": {
    en: "A server error occurred.",
    es: "Se produjo un error en el servidor.",
    ja: "サーバーエラーが発生しました。",
    zh: "服务器发生错误。",
  },
  "요청한 경로를 찾을 수 없습니다.": {
    en: "Requested route not found.",
    es: "No se encontró la ruta solicitada.",
    ja: "要求されたパスが見つかりません。",
    zh: "未找到请求的路径。",
  },
  "데모 경기를 찾을 수 없습니다.": {
    en: "Demo game not found.",
    es: "No se encontró el partido de demostración.",
    ja: "デモ試合が見つかりません。",
    zh: "未找到该演示比赛。",
  },
  "데모 영상을 찾을 수 없습니다.": {
    en: "Demo video not found.",
    es: "No se encontró el vídeo de demostración.",
    ja: "デモ映像が見つかりません。",
    zh: "未找到演示视频。",
  },
  "분석 작업을 찾을 수 없습니다.": {
    en: "Analysis job not found.",
    es: "No se encontró el trabajo de análisis.",
    ja: "分析が見つかりません。",
    zh: "未找到分析任务。",
  },
  "영상과 파일 정보를 확인해 주세요.": {
    en: "Check the video and file details.",
    es: "Comprueba el vídeo y los datos del archivo.",
    ja: "映像とファイル情報を確認してください。",
    zh: "请检查视频和文件信息。",
  },
  "제목은 최대 120자까지 입력할 수 있습니다.": {
    en: "Title must be 120 characters or fewer.",
    es: "El título puede tener como máximo 120 caracteres.",
    ja: "タイトルは最大120文字までです。",
    zh: "标题最多可输入 120 个字符。",
  },
  "최대 100 MB 파일까지 업로드할 수 있습니다.": {
    en: "Files up to 100 MB can be uploaded.",
    es: "Se pueden subir archivos de hasta 100 MB.",
    ja: "最大100 MBまでのファイルをアップロードできます。",
    zh: "最多支持上传 100 MB 的文件。",
  },
  "MP4 형식으로 업로드해 주세요.": {
    en: "Please upload an MP4 file.",
    es: "Sube un archivo en formato MP4.",
    ja: "MP4形式でアップロードしてください。",
    zh: "请上传 MP4 格式文件。",
  },
  "분석 결과를 준비하고 있습니다.": {
    en: "Preparing analysis results.",
    es: "Preparando los resultados del análisis.",
    ja: "分析結果を準備しています。",
    zh: "正在准备分析结果。",
  },
  "분석 결과가 없습니다.": {
    en: "No analysis result available.",
    es: "No hay resultados de análisis.",
    ja: "分析結果がありません。",
    zh: "暂无分析结果。",
  },
  "영상을 찾을 수 없습니다.": {
    en: "Video not found.",
    es: "No se encontró el vídeo.",
    ja: "映像が見つかりません。",
    zh: "未找到视频。",
  },
  "장면과 재생 위치, 메모를 확인해 주세요.": {
    en: "Check the scene, timestamp, and note text.",
    es: "Comprueba la escena, el instante y el texto de la nota.",
    ja: "シーン、再生位置、メモ内容を確認してください。",
    zh: "请检查片段、时间点和笔记内容。",
  },
  "영상을 디코딩할 수 없습니다. H.264 MP4 파일인지 확인해 주세요.": {
    en: "Could not decode the video. Check that it is an H.264 MP4 file.",
    es: "No se pudo decodificar el vídeo. Comprueba que sea un MP4 H.264.",
    ja: "映像をデコードできません。H.264形式のMP4か確認してください。",
    zh: "无法解码该视频，请确认是否为 H.264 MP4 文件。",
  },
  "최대 30초 길이의 클립만 분석할 수 있습니다.": {
    en: "Only clips up to 30 seconds can be analyzed.",
    es: "Solo se pueden analizar clips de hasta 30 segundos.",
    ja: "最大30秒までのクリップのみ分析できます。",
    zh: "仅支持分析最长 30 秒的片段。",
  },
  "영상 분석 중 오류가 발생했습니다.": {
    en: "An error occurred while analyzing the video.",
    es: "Se produjo un error al analizar el vídeo.",
    ja: "映像の分析中にエラーが発生しました。",
    zh: "分析视频时发生错误。",
  },
};

const ERROR_CODES: Record<string, LocalizedRecord> = {
  invalid_request: {
    en: "Invalid request.",
    es: "Solicitud no válida.",
    ja: "リクエスト内容を確認してください。",
    zh: "请求无效，请检查输入。",
  },
  unauthenticated: {
    en: "Please log in to continue.",
    es: "Inicia sesión para continuar.",
    ja: "ログインが必要です。",
    zh: "请先登录。",
  },
  not_found: {
    en: "Requested item was not found.",
    es: "No se encontró el elemento solicitado.",
    ja: "対象が見つかりません。",
    zh: "未找到请求的内容。",
  },
  result_pending: {
    en: "Analysis results are still being prepared.",
    es: "Los resultados aún se están preparando.",
    ja: "分析結果を準備しています。",
    zh: "分析结果正在准备中。",
  },
  no_result: {
    en: "No analysis result available.",
    es: "No hay resultados disponibles.",
    ja: "分析結果がありません。",
    zh: "暂无分析结果。",
  },
  file_too_large: {
    en: "File exceeds the 100 MB limit.",
    es: "El archivo supera el límite de 100 MB.",
    ja: "ファイルサイズが100 MBの上限を超えています。",
    zh: "文件大小超过 100 MB 限制。",
  },
  unsupported_media: {
    en: "Unsupported format. Please upload an MP4 file.",
    es: "Formato no compatible. Sube un archivo MP4.",
    ja: "非対応の形式です。MP4ファイルをアップロードしてください。",
    zh: "不支持的文件格式，请上传 MP4 文件。",
  },
  unprocessable_video: {
    en: "The video could not be processed.",
    es: "No se pudo procesar el vídeo.",
    ja: "映像を処理できませんでした。",
    zh: "无法处理该视频。",
  },
  analysis_failed: {
    en: "Video analysis failed.",
    es: "Error en el análisis del vídeo.",
    ja: "映像の分析に失敗しました。",
    zh: "视频分析失败。",
  },
};

const SEEDED_NOTE_01_KO =
  "반대편 공격수의 위치와 가까운 수비수 간격을 다음 훈련에서 확인.";
const SEEDED_NOTE_01: LocalizedRecord = {
  en: "Review the weak-side attacker's position and nearest-defender gap in the next practice.",
  es: "Revisar la posición del atacante del lado débil y la distancia al defensor más cercano en el próximo entrenamiento.",
  ja: "逆サイドの攻撃選手の位置と最も近い守備者との間隔を次の練習で確認。",
  zh: "下次训练重点查看弱侧进攻球员站位及与最近防守人的间距。",
};

const HTTP_FALLBACK: Record<NonKoLocale, (status: string) => string> = {
  en: (s) => `Request failed (HTTP ${s}).`,
  es: (s) => `No se pudo procesar la solicitud (HTTP ${s}).`,
  ja: (s) => `リクエストを処理できませんでした (HTTP ${s})。`,
  zh: (s) => `请求处理失败 (HTTP ${s})。`,
};

export function serverText(raw: string, locale: Locale): string {
  if (locale === "ko") return raw;
  return SERVER_STRINGS[raw]?.[locale] ?? raw;
}

/** "2015 크리스마스 · CLE @ GSW" -> "2015 크리스마스"; without an event name, "2016.01.18". */
export function demoEventLabel(demo: DemoSummary, locale: Locale): string {
  const title = serverText(demo.title, locale);
  const separator = title.indexOf(" · ");
  const event = separator > 0 ? title.slice(0, separator).trim() : "";
  return event && event !== demo.matchup ? event : demo.game_date.replaceAll("-", ".");
}

export function errorText(code: string, raw: string, locale: Locale): string {
  if (locale === "ko") return raw;
  const byMessage = ERROR_MESSAGES[raw]?.[locale];
  if (byMessage) return byMessage;
  const httpMatch = code.match(/^http_(\d+)$/);
  if (httpMatch) return HTTP_FALLBACK[locale](httpMatch[1]);
  const byCode = ERROR_CODES[code]?.[locale];
  if (byCode) return byCode;
  return raw;
}

export function playerLabel(label: string, locale: Locale): string {
  if (locale === "ko") return label;
  const match = label.match(/^(\d+)번$/);
  if (!match) return label;
  const num = match[1];
  if (locale === "ja") return `${num}番`;
  if (locale === "zh") return `${num}号`;
  return `#${num}`;
}

export function noteText(note: Note, locale: Locale): string {
  if (locale === "ko") return note.text;
  if (note.id === "demo-note-01" && note.text === SEEDED_NOTE_01_KO) {
    return SEEDED_NOTE_01[locale];
  }
  return note.text;
}
