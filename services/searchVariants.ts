export function normalizeTitleForMatch(title: string): string {
  return title
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[：]/g, ":")
    .replace(/[！]/g, "!")
    .replace(/[？]/g, "?")
    .replace(/[（]/g, "(")
    .replace(/[）]/g, ")")
    .toLowerCase();
}

export const DEFAULT_MAX_SEARCH_VARIANTS = 8;

/**
 * Compact bidirectional Simplified <-> Traditional mapping covering common
 * film, TV, anime, and drama title characters (strictly 1-to-1 pairs,
 * intentionally avoiding ambiguous characters like 台/后/干/里).
 */
const ST_PAIRS =
  "剧劇场場爱愛国國时時间間这這個个们們来來說说话話认認識识长長门門开開关關" +
  "见見现現實实应應該该让讓过過还還进進远遠运運达達选選边邊连連迟遲医醫东東车車" +
  "马馬鱼魚鸟鳥龙龍凤鳳云雲风風飞飛饭飯饮飲馆館乐樂书書画畫听聽声聲气氣万萬" +
  "与與专專業业华華协協单單卖賣厂廠厅廳历歷压壓厌厭县縣双雙变變叠疊战戰戏戲" +
  "户戶执執扩擴扫掃扬揚扰擾抚撫抛拋抠摳抡掄抢搶护護报報担擔拟擬拢攏拣揀拥擁" +
  "拦攔拧擰拨撥择擇挂掛挚摯挛攣挝撾挞撻挟挾挠撓挡擋挣掙挤擠挥揮捞撈损損捡撿" +
  "换換捣搗据據揽攬搁擱搅攪摆擺摊攤撑撐敌敵敛斂数數断斷无無旧舊旷曠昼晝显顯" +
  "晒曬晓曉晕暈晖暉暂暫暧曖术術机機杀殺杂雜权權杨楊飙飆余餘锯鋸镖鏢谍諜谜謎" +
  "视視频頻电電脑腦网網络絡游遊动動传傳记記悬懸惊驚灾災难難险險终終结結归歸" +
  "梦夢绝絕师師侠俠剑劍枪槍炮砲弹彈伤傷泪淚恋戀缘緣离離别別团團圆圓亲親军軍" +
  "队隊证證词詞审審狱獄围圍对對错錯虚虛钢鋼铁鐵银銀铜銅钻鑽宝寶环環岛島屿嶼" +
  "陆陸涛濤渊淵湾灣镇鎮庄莊园園宫宮阁閣楼樓桥橋舰艦舱艙腾騰跃躍赶趕闯闖荡蕩" +
  "驾駕驶駛轨軌迹跡寻尋觅覓踪蹤遗遺陨隕灭滅复復诞誕启啟创創设設构構筑築毁毀" +
  "坏壞补補药藥疗療诊診兽獸灵靈圣聖节節岁歲发發击擊隐隱语語译譯试試诗詩诚誠" +
  "诡詭询詢详詳误誤诱誘读讀课課谁誰调調谅諒谈談谊誼谋謀谎謊谐諧谢謝谣謠谦謙" +
  "谨謹谱譜贝貝负負财財责責贤賢败敗货貨质質贩販贪貪贫貧购購贯貫贴貼贵貴费費" +
  "贺賀贼賊资資赌賭赏賞赐賜赔賠赖賴赛賽赢贏转轉轮輪软軟轻輕载載轿轎较較辅輔" +
  "辈輩辉輝输輸辞辭辩辯迁遷迈邁违違递遞遥遙邓鄧郑鄭邻鄰释釋钟鐘钥鑰钱錢铃鈴" +
  "销銷锁鎖锋鋒锦錦链鏈镜鏡闪閃闭閉问問闲閒闷悶闹鬧闻聞阅閱阳陽阴陰阵陣阶階际際" +
  "随隨雾霧静靜颜顏题題颗顆额額颤顫饰飾饱飽饼餅驱驅驳駁驻駐骇駭验驗骑騎骗騙" +
  "骚騷鲜鮮鸣鳴鸡雞鸦鴉鸭鴨鸽鴿鸿鴻鹅鵝鹰鷹麦麥黄黃齐齊齿齒龄齡龟龜叙敘吴吳" +
  "员員呜嗚响響处處备備奖獎妈媽妆妝学學宁寧孙孫宠寵宽寬寿壽尘塵层層帅帥帮幫" +
  "带帶广廣庆慶废廢异異弯彎强強当當录錄彻徹态態总總恶惡愿願极極标標树樹" +
  "样樣检檢欢歡欧歐残殘毕畢汉漢汤湯没沒沧滄泽澤浅淺测測济濟浑渾浓濃涌湧涨漲" +
  "润潤渔漁温溫湿濕满滿滨濱滩灘潜潛灯燈灿燦炉爐点點炼煉烂爛烟煙烦煩烧燒热熱" +
  "焕煥爷爺独獨狮獅猎獵猪豬猫貓献獻产產疯瘋痴癡监監盖蓋盗盜盘盤众眾睁睜着著" +
  "码碼础礎确確碍礙礼禮祸禍税稅稳穩穷窮窃竊窝窩竞競笔筆笼籠简簡篮籃系係纠糾" +
  "红紅约約级級纪紀纯純纳納纵縱纷紛纸紙纹紋纽紐线線练練组組细細绍紹经經绑綁" +
  "绘繪给給统統继繼绩績绪緒续續维維绿綠缓緩编編缝縫缩縮罗羅罚罰罢罷义義职職" +
  "联聯聪聰肿腫胀脹胁脅胶膠脉脈脏臟脚腳脱脫脸臉舆輿艺藝苍蒼苏蘇范範荣榮获獲" +
  "营營蓝藍虫蟲蚀蝕蛮蠻衔銜装裝袭襲观觀规規览覽觉覺誉譽计計订訂讨討训訓议議" +
  "讯訊讲講许許论論访訪评評诉訴" +
  "头頭夹夾夺奪奋奮奥奧妇婦婴嬰婶嬸岭嶺岳嶽峡峽崭嶄巅巔账帳帧幀币幣庐廬" +
  "库庫庙廟弃棄张張御禦忧憂怀懷怂慫怜憐恳懇悦悅惨慘惩懲惯慣懒懶";

const S2T_MAP = new Map<string, string>();
const T2S_MAP = new Map<string, string>();

for (let i = 0; i + 1 < ST_PAIRS.length; i += 2) {
  const s = ST_PAIRS[i];
  const t = ST_PAIRS[i + 1];
  if (s === t) continue;
  if (!S2T_MAP.has(s)) S2T_MAP.set(s, t);
  if (!T2S_MAP.has(t)) T2S_MAP.set(t, s);
}

/** @internal Exported for dictionary integrity unit tests */
export const _SCRIPT_MAP_SIZE = {
  s2t: S2T_MAP.size,
  t2s: T2S_MAP.size,
  pairStringLength: ST_PAIRS.length,
};

function convertByMap(text: string, map: Map<string, string>): string {
  let changed = false;
  let out = "";
  for (const ch of text) {
    const mapped = map.get(ch);
    if (mapped !== undefined) {
      changed = true;
      out += mapped;
    } else {
      out += ch;
    }
  }
  return changed ? out : text;
}

export function toSimplified(text: string): string {
  if (!text) return "";
  return convertByMap(text, T2S_MAP);
}

export function toTraditional(text: string): string {
  if (!text) return "";
  return convertByMap(text, S2T_MAP);
}

const SEASON_EPISODE_PATTERNS: RegExp[] = [
  // Bracketed season/episode tags anywhere or trailing, e.g. （第四季） (Season 2) [EP01]
  /\s*[（([【]\s*(?:第\s*[一二三四五六七八九十百零两兩\d]+\s*[季部集]|season\s*\d+|part\s*(?:\d+|[ivx]+)|s\d{1,2}(?:\s*e(?:p)?\s*\d{1,3})?|ep\s*\d{1,3})\s*[）)\]】]/gi,
  // Bare trailing Chinese season/part/episode suffix (supports no-space titles like "封神第一部")
  /[\s:：·\-—–]*第\s*[一二三四五六七八九十百零两兩\d]+\s*[季部集]\s*$/gi,
  // Bare trailing Latin season/episode/part suffix, e.g. " Season 2", " S01E02", " S02", " EP12", " Part 2"
  /(?:[\s:：·\-—–]+|\b)(?:season\s*\d+|part\s*(?:\d+|[ivx]+)|s\d{1,2}(?:\s*e(?:p)?\s*\d{1,3})?|ep\s*\d{1,3})\s*$/gi,
];

function cleanEdgesAndSpaces(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/^[\s:：·\-—–~～/／|｜,，.。!！?？]+/, "")
    .replace(/[\s:：·\-—–~～/／|｜,，.。]+$/, "")
    .trim();
}

/**
 * Strip season / episode / part suffixes such as 第X季, 第X部, 第X集,
 * Season X, SXX, SXXEYY, EPxx, and Part X (bare or bracketed).
 */
export function stripSeasonEpisodeSuffix(title: string): string {
  let current = title.trim();
  if (!current) return "";

  for (let pass = 0; pass < 3; pass++) {
    let next = current;
    for (const pattern of SEASON_EPISODE_PATTERNS) {
      pattern.lastIndex = 0;
      const candidate = cleanEdgesAndSpaces(next.replace(pattern, " "));
      if (candidate.length > 0) {
        next = candidate;
      }
    }
    if (next === current) break;
    current = next;
  }

  return cleanEdgesAndSpaces(current);
}

/**
 * Remove parenthetical/bracketed subtitles and normalize redundant whitespace
 * and edge punctuation.
 */
export function stripBracketedSubtitleAndPunctuation(title: string): string {
  const withoutBrackets = title
    .replace(/（[^）]*）/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/【[^】]*】/g, " ")
    .replace(/\[[^\]]*\]/g, " ");

  const cleaned = cleanEdgesAndSpaces(
    withoutBrackets.replace(/[·•・]+/g, " ").replace(/([:：\-—–])\s*\1+/g, "$1")
  );
  return cleaned.length > 0 ? cleaned : cleanEdgesAndSpaces(title);
}

export interface SearchVariantOptions {
  maxVariants?: number;
}

/**
 * Generate deduplicated progressive search query variants for a video title:
 * 1. Original trimmed title
 * 2. Without season/episode suffixes (第X季/部/集, Season X, SXX, EPxx, Part X)
 * 3. Without bracketed subtitles and redundant whitespace/punctuation
 * 4. Simplified/Traditional conversions of each stage
 *
 * Total count is bounded by `maxVariants` (default DEFAULT_MAX_SEARCH_VARIANTS).
 */
export function generateSearchVariants(
  title: string,
  options: SearchVariantOptions = {}
): string[] {
  const raw = typeof title === "string" ? title.trim() : "";
  if (!raw) return [];

  const maxVariants = Math.max(
    1,
    Number.isFinite(options.maxVariants)
      ? Math.floor(options.maxVariants as number)
      : DEFAULT_MAX_SEARCH_VARIANTS
  );

  const variants: string[] = [];
  const seen = new Set<string>();

  const push = (candidate: string): boolean => {
    const trimmed = candidate.trim();
    if (!trimmed) return false;
    const key = normalizeTitleForMatch(trimmed);
    if (!key || seen.has(key)) return false;
    if (variants.length >= maxVariants) return false;
    seen.add(key);
    variants.push(trimmed);
    return true;
  };

  // Stage 1: original
  push(raw);
  if (variants.length >= maxVariants) return variants;

  // Stage 2: strip season/episode suffix
  const noSeason = stripSeasonEpisodeSuffix(raw);
  push(noSeason);
  if (variants.length >= maxVariants) return variants;

  // Stage 3: strip bracketed subtitles & redundant whitespace/punctuation
  // (also re-strip season/episode suffix for titles like "慶餘年 第二季（精編版）")
  const origNoBracket = stripBracketedSubtitleAndPunctuation(raw);
  const noBracketNoSeason = stripSeasonEpisodeSuffix(origNoBracket);
  push(stripBracketedSubtitleAndPunctuation(noSeason));
  push(noBracketNoSeason);
  push(origNoBracket);
  if (variants.length >= maxVariants) return variants;

  // Stage 4: bidirectional Simplified <-> Traditional conversions of each unique base stage
  const bases = [...variants];
  for (const base of bases) {
    if (variants.length >= maxVariants) break;
    push(toSimplified(base));
    if (variants.length >= maxVariants) break;
    push(toTraditional(base));
  }

  return variants;
}
