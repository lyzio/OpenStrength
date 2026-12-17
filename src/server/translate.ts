// Rough English -> Swedish translation of exercise names (word level, with a few
// phrase overrides). Good enough to find exercises; the admin can correct any name.

const PHRASES: Record<string, string> = {
  "bench press": "bänkpress",
  "military press": "militärpress",
  "leg press": "benpress",
  "shoulder press": "axelpress",
  "romanian deadlift": "rumänsk marklyft",
  "stiff-legged deadlift": "raka marklyft",
  "good morning": "good morning",
  "push-up": "armhävning",
  "push up": "armhävning",
  "push ups": "armhävningar",
  "pushups": "armhävningar",
  "pull-up": "räckhäng",
  "pullups": "räckhäng",
  "chin-up": "chins",
  "sit-up": "situps",
  "sit up": "situps",
  "step-up": "uppsteg",
  "one arm": "enarms",
  "one-arm": "enarms",
  "one leg": "enbens",
  "single leg": "enbens",
  "single-leg": "enbens",
  "close grip": "smalt grepp",
  "close-grip": "smalt grepp",
  "wide grip": "brett grepp",
  "wide-grip": "brett grepp",
  "medium grip": "medelbrett grepp",
  "reverse grip": "omvänt grepp",
  "front squat": "frontböj",
  "overhead press": "axelpress ovanför huvudet",
  "lat pulldown": "latsdrag",
  "calf raise": "vadpress",
  "calf raises": "vadpress",
  "bent over": "framåtlutad",
  "bent-over": "framåtlutad",
  "side lateral raise": "sidolyft",
  "lateral raise": "sidolyft",
  "triceps extension": "tricepsextension",
  "triceps pushdown": "triceps pushdown",
  "hammer curl": "hammarcurl",
  "preacher curl": "preacher curl",
  "leg curl": "bencurl",
  "leg extension": "benextension",
  "hip thrust": "höftlyft",
  "farmer's walk": "bondgång",
  "mountain climbers": "bergsklättrare",
};

const WORDS: Record<string, string> = {
  press: "press", presses: "pressar", dumbbell: "hantel", dumbbells: "hantlar", db: "hantel",
  arm: "arm", arms: "armar", barbell: "skivstång", curl: "curl", curls: "curls",
  one: "en", two: "två", cable: "kabel", stretch: "stretch", standing: "stående",
  kettlebell: "kettlebell", kettlebells: "kettlebells", bench: "bänk", squat: "knäböj",
  squats: "knäböj", raise: "lyft", raises: "lyft", seated: "sittande", up: "upp",
  ups: "upp", leg: "ben", legs: "ben", legged: "bens", triceps: "triceps", tricep: "triceps",
  incline: "lutande", decline: "lutande nedåt", row: "rodd", rows: "rodd", grip: "grepp",
  extension: "extension", extensions: "extensioner", lying: "liggande", side: "sido",
  push: "tryck", with: "med", machine: "maskin", clean: "frivändning", reverse: "omvänd",
  deadlift: "marklyft", deadlifts: "marklyft", over: "över", overhead: "ovanför huvudet",
  calf: "vad", calves: "vader", chest: "bröst", jump: "hopp", jumps: "hopp", bar: "stång",
  front: "fram", smith: "smith", crunch: "crunch", crunches: "crunches", shoulder: "axel",
  shoulders: "axlar", band: "gummiband", bands: "gummiband", pull: "drag", bent: "böjd",
  back: "rygg", wrist: "handled", close: "smal", snatch: "ryck", ball: "boll", hip: "höft",
  single: "enkel", the: "", lateral: "sido", palms: "handflator", palm: "handflata",
  smr: "SMR", hamstring: "hamstring", hamstrings: "hamstrings", floor: "golv", on: "på",
  box: "låda", wide: "bred", neck: "nacke", alternating: "alternerande", alternate: "alternerande",
  rear: "bakre", split: "split", to: "till", jerk: "stöt", hang: "häng", hanging: "hängande",
  flyes: "flyes", flye: "fly", fly: "fly", a: "", pulley: "block", rope: "rep", and: "och",
  knee: "knä", knees: "knän", glute: "säte", glutes: "säte", lunge: "utfall", lunges: "utfall",
  shrug: "axelryck", shrugs: "axelryck", high: "hög", kneeling: "knästående", power: "kraft",
  weighted: "belastad", sit: "sit", circles: "cirklar", from: "från", behind: "bakom",
  in: "i", rotation: "rotation", rotations: "rotationer", pulldown: "nedåtdrag",
  pulldowns: "nedåtdrag", plate: "viktskiva", leverage: "häving", hammer: "hammar",
  throw: "kast", good: "good", delt: "axel", sled: "släde", low: "låg", upright: "upprätt",
  straight: "rak", quad: "framsida lår", quads: "framsida lår", quadriceps: "framsida lår",
  morning: "morning", bridge: "brygga", head: "huvud", chains: "kedjor", chain: "kedja",
  body: "kropps", chin: "chins", ez: "EZ", exercise: "övning", double: "dubbel", biceps: "biceps",
  bicep: "biceps", down: "ned", stance: "stans", groin: "ljumske", medicine: "medicin",
  balance: "balans", step: "steg", sprint: "sprint", sprints: "sprinter", pullover: "pullover",
  long: "lång", lift: "lyft", pushdown: "pushdown", cross: "kors", crossover: "crossover",
  lat: "lats", flat: "plan", twist: "vridning", twists: "vridningar", sumo: "sumo",
  linear: "linjär", military: "militär", stiff: "stel", suspended: "hängande", ab: "mage",
  drag: "drag", against: "mot", walking: "gående", walk: "gång", dips: "dips", dip: "dips",
  bodyweight: "kroppsvikt", butt: "rumpa", wall: "vägg", chair: "stol", blocks: "block",
  oblique: "sned", elevated: "upphöjd", external: "extern", internal: "intern", hops: "hopp",
  hop: "hopp", isometric: "isometrisk", supine: "ryggliggande", prone: "magliggande",
  adductor: "adduktor", adductors: "adduktorer", adduction: "adduktion", adductions: "adduktioner",
  abductor: "abduktor", abductors: "abduktorer", windmill: "väderkvarn", windmills: "väderkvarnar",
  deltoid: "deltoid", backward: "bakåt", forward: "framåt", through: "genom", rollout: "rollout",
  medium: "medelbrett", full: "full", hack: "hack", bend: "böj", bends: "böj",
  attachment: "fäste", iron: "järn", lower: "nedre", upper: "övre", off: "av",
  concentration: "koncentrations", depth: "djup", kick: "spark", kicks: "sparkar",
  kickback: "bakåtspark", face: "ansikte", flexor: "böjare", flexors: "böjare", flexion: "flexion",
  ham: "hamstring", cone: "kon", thigh: "lår", muscle: "muskel", drill: "övning",
  resistance: "motstånd", narrow: "smal", rack: "ställning", speed: "fart", roller: "rulle",
  bike: "cykel", bicycling: "cykling", stationary: "stationär", touchers: "tåtouch",
  bound: "språng", ankle: "fotled", tibialis: "tibialis", arnold: "arnold", atlas: "atlas",
  trainer: "träning", board: "bräda", skull: "skalle", crusher: "krossare", skullcrusher: "skullcrusher",
  thrust: "lyft", crawl: "krypning", mid: "mellan", bottoms: "bottoms", position: "position",
  rocky: "rocky", flip: "flip", russian: "ryska", elbows: "armbågar", elbow: "armbåge",
  hands: "händer", hand: "hand", car: "bil", quick: "snabb", handle: "handtag",
  extended: "utsträckt", of: "av", response: "respons", dead: "död", deficit: "underläge",
  leap: "språng", version: "version", facing: "vänd", pronated: "överhandsgrepp", dynamic: "dynamisk",
  range: "rörelse", frog: "groda", chins: "chins", below: "under", hug: "kram",
  hyperextension: "ryggextension", hyperextensions: "ryggextensioner", intermediate: "mellannivå",
  inverted: "inverterad", jackknife: "fällkniv", load: "last", halo: "halo", pistol: "pistol",
  turkish: "turkisk", get: "get", style: "stil", parallel: "parallell", tuck: "hopkurad",
  tucks: "hopkurade", landmine: "landmine", jammer: "jammer", t: "T", middle: "mitten",
  olympic: "olympisk", your: "din", swings: "svingar", swing: "sving", slam: "slam",
  open: "öppen", laterals: "sidolyft", pallof: "pallof", pelvic: "bäcken", tilt: "tilt",
  peroneals: "peroneus", plank: "planka", plyo: "plyo", feet: "fötter", foot: "fot",
  rickshaw: "rickshaw", running: "löpning", run: "löpning", harness: "sele", stride: "kliv",
  spider: "spindel", toe: "tå", zottman: "zottman", advanced: "avancerad", air: "luft",
  all: "alla", fours: "fyra", heel: "häl", diagonal: "diagonal", renegade: "renegade",
  anterior: "främre", anti: "anti", gravity: "gravitation", around: "runt", worlds: "världen",
  stone: "sten", stones: "stenar", axle: "axel", assisted: "assisterad", apart: "isär",
  guillotine: "giljotin", battling: "slag", ropes: "rep", bear: "björn", powerlifting: "styrkelyft",
  bosu: "bosu", multiple: "flera", skip: "hopprep", skipping: "hopprep", brachialis: "brachialis",
  butterfly: "butterfly", judo: "judo", drivers: "drivare", carioca: "carioca", cat: "katt",
  catch: "fånga", point: "punkt", release: "släpp", stability: "stabilitet", child: "barnets",
  pose: "ställning", circus: "cirkus", bell: "klocka", clock: "klocka", cocoons: "kokonger",
  conan: "conan", wheel: "hjul", crucifix: "krucifix", cuban: "kubansk", dancer: "dansarens",
  bug: "bugg", donkey: "åsna", downward: "nedåtriktad", drop: "drop", neutral: "neutralt",
  pronation: "pronation", supination: "supination", scaption: "scaption", elliptical: "crosstrainer",
  farmer: "bonde", fast: "snabb", finger: "finger", flutter: "fladder", frankenstein: "frankenstein",
  freehand: "fri", hurdle: "häck", motion: "rörelse", gironda: "gironda", sternum: "bröstben",
  goblet: "goblet", pins: "pinnar", pin: "pinne", gorilla: "gorilla", groiners: "groiners",
  handstand: "handstående", pike: "pike", heaving: "häv", heavy: "tung", bag: "säck",
  no: "ingen", it: "IT", iliotibial: "iliotibial", tract: "band", inchworm: "mätarmask",
  straps: "remmar", crosses: "kors", squeeze: "klämma", squeezes: "klämmor", sides: "sidor",
  wipers: "vindrutetorkare", jm: "JM", janda: "janda", jefferson: "jefferson", jogging: "joggning",
  keg: "fat", figure: "figur", between: "mellan", pirate: "pirat", ships: "skepp",
  seesaw: "gungbräda", thruster: "thruster", kipping: "kipping", across: "över", bars: "stänger",
  forearm: "underarm", latissimus: "latissimus", dorsi: "dorsi", iso: "iso", part: "del",
  start: "start", technique: "teknik", acceleration: "acceleration", log: "stock",
  london: "london", looking: "tittar", at: "på", ceiling: "taket", cambered: "böjd",
  scoop: "skopa", mixed: "blandat", monster: "monster", mountain: "berg", climbers: "klättrare",
  moving: "rörlig", claw: "klo", series: "serie", natural: "naturlig", para: "para",
  supinated: "underhandsgrepp", half: "halv", locust: "gräshoppa", handed: "händig",
  otis: "otis", into: "in i", physioball: "pilatesboll", piriformis: "piriformis", pinch: "nyp",
  platform: "plattform", slides: "glid", plie: "plié", posterior: "bakre", partials: "partiella",
  stairs: "trappor", manual: "manuell", prowler: "prowler", pyramid: "pyramid", delivery: "leverans",
  pulls: "drag", recumbent: "liggcykel", return: "retur", rhomboids: "rhomboideus",
  carry: "bärande", ring: "ring", rocket: "raket", rocking: "gungande", climb: "klättring",
  jumping: "hoppande", round: "rund", world: "världens", rowing: "rodd", runner: "löparens",
  sandbag: "sandsäck", scapular: "skulder", scissor: "sax", scissors: "sax", mornings: "mornings",
  see: "se", saw: "såg", shotgun: "hagelgevär", shuffle: "shuffle", progression: "progression",
  skating: "skridsko", sledgehammer: "slägga", spell: "spell", caster: "caster", spinal: "ryggrads",
  movers: "rörare", stairmaster: "trappmaskin", wood: "ved", chop: "hugg", above: "ovanför",
  gastrocnemius: "gastrocnemius", soleus: "soleus", achilles: "akilles", touches: "touch",
  towel: "handduk", star: "stjärn", mill: "kvarn", stomach: "mage", vacuum: "vakuum",
  superman: "superman", fallout: "fallout", svend: "svend", tate: "tate", straddle: "grensle",
  tire: "däck", torso: "bål", trail: "spår", trap: "trapezius", underhand: "underhandsgrepp",
  grab: "grepp", upward: "uppåt", pullup: "räckhäng", vertical: "vertikal", sissy: "sissy",
  wind: "vind", sprints_: "sprinter", greatest: "bästa", yoke: "ok", zercher: "zercher",
  roll: "rulla", rolling: "rullande", shin: "smalben", lats: "lats", abs: "mage",
  abdominal: "mage", abdominals: "mage",
};

const KEEP_UPPER = new Set(["ez", "smr", "db", "t", "v", "it", "jm"]);

function applyPhrases(s: string): string {
  let out = s.toLowerCase();
  const keys = Object.keys(PHRASES).sort((a, b) => b.length - a.length);
  for (const k of keys) {
    out = out.split(k).join(`\u0001${PHRASES[k]}\u0002`);
  }
  return out;
}

export function translateName(name: string): string {
  const marked = applyPhrases(name);
  // Protected (already translated) segments sit between \u0001 and \u0002.
  const parts = marked.split(/(\u0001[^\u0002]*\u0002)/);
  const out: string[] = [];
  for (const part of parts) {
    if (part.startsWith("\u0001")) {
      out.push(part.slice(1, -1));
      continue;
    }
    out.push(
      part.replace(/[a-zà-ÿ']+/g, (w) => {
        const base = w.replace(/'s$/, "");
        const hit = WORDS[base];
        if (hit !== undefined) return hit;
        if (KEEP_UPPER.has(base)) return base.toUpperCase();
        return w;
      }),
    );
  }
  const text = out.join("").replace(/\s+/g, " ").replace(/\s+([,)])/g, "$1").replace(/\(\s+/g, "(").trim();
  const final = text.replace(/\s+-\s+/g, " - ");
  return final.charAt(0).toUpperCase() + final.slice(1);
}

export const MUSCLES_SV: Record<string, string> = {
  abdominals: "Mage",
  abductors: "Abduktorer",
  adductors: "Adduktorer",
  biceps: "Biceps",
  calves: "Vader",
  chest: "Bröst",
  forearms: "Underarmar",
  glutes: "Säte",
  hamstrings: "Baksida lår",
  lats: "Latsen",
  "lower back": "Ländrygg",
  "middle back": "Mellanrygg",
  neck: "Nacke",
  quadriceps: "Framsida lår",
  shoulders: "Axlar",
  traps: "Trapezius",
  triceps: "Triceps",
};

export const EQUIPMENT_SV: Record<string, string> = {
  "body only": "Kroppsvikt",
  machine: "Maskin",
  other: "Övrigt",
  "foam roll": "Foam roller",
  kettlebells: "Kettlebell",
  dumbbell: "Hantel",
  cable: "Kabel",
  barbell: "Skivstång",
  bands: "Gummiband",
  "medicine ball": "Medicinboll",
  "exercise ball": "Pilatesboll",
  "e-z curl bar": "EZ-stång",
};

export function muscleSv(m: string): string {
  return MUSCLES_SV[m] ?? m;
}

/** 0.15: the names of the muscles in the language of the user. English comes from the source ids ("lower back" becomes "Lower back"). */
const capital = (id: string): string => id.charAt(0).toUpperCase() + id.slice(1);
export function muscleLabels(lang: "sv" | "en"): Record<string, string> {
  if (lang === "sv") return MUSCLES_SV;
  return Object.fromEntries(Object.keys(MUSCLES_SV).map((m) => [m, capital(m)]));
}
/** Equipment names. Swedish only has some of them (the others show as they are); English has all that the exercises use. */
export function equipmentLabels(db: { prepare(sql: string): { all(): unknown[] } }, lang: "sv" | "en"): Record<string, string> {
  if (lang === "sv") return EQUIPMENT_SV;
  const rows = db.prepare("SELECT DISTINCT equipment FROM exercises WHERE equipment IS NOT NULL").all() as { equipment: string }[];
  const ids = new Set([...Object.keys(EQUIPMENT_SV), ...rows.map((r) => r.equipment)]);
  return Object.fromEntries([...ids].map((e) => [e, capital(e)]));
}
