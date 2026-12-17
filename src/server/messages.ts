// 0.15: the messages of the server. They are written in Swedish in the code (as before) and translated when the answer is sent,
// to the language of the account. tests/i18n.test.ts checks that every message in the code is here.
import type { Lang } from "../shared/lang.ts";

/** Whole messages. */
export const MESSAGES_EN: Record<string, string> = {
  "Fel användarnamn eller PIN.": "Wrong username or PIN.",
  "Övningen finns inte.": "The exercise does not exist.",
  "Ange API-nyckel.": "Enter an API key.",
  "Passet finns inte.": "The workout does not exist.",
  "Passet finns inte eller är redan avslutat.": "The workout does not exist or is already finished.",
  "Ange hur länge du tränade.": "Enter how long you trained.",
  "Tryck Starta styrkan först.": "Press Start strength first.",
  "Passet finns inte eller är inte avslutat.": "The workout does not exist or is not finished.",
  "Passet kan inte ligga i framtiden.": "The workout cannot be in the future.",
  "Välj typ av uppvärmning.": "Choose a type of warm-up.",
  "Uppvärmningen kan inte startas nu.": "The warm-up cannot be started now.",
  "Passet är redan avslutat.": "The workout is already finished.",
  "Hittades inte.": "Not found.",
  "Testet kräver en uppskattad max för övningen.": "The test needs an estimated max for the exercise.",
  "Inget test pågår.": "No test is running.",
  "Planen finns inte.": "The plan does not exist.",
  "Du har redan ett pågående pass. Avsluta eller släng det först.": "You already have a workout in progress. Finish or discard it first.",
  "Fel lösenord.": "Wrong password.",
  "Användarnamn: 2–32 tecken (bokstäver, siffror, _ . -).": "Username: 2–32 characters (letters, digits, _ . -).",
  "PIN måste vara exakt 6 siffror.": "The PIN must be exactly 6 digits.",
  "Användarnamnet finns redan.": "The username is already taken.",
  "Användaren finns inte.": "The user does not exist.",
  "För stor förfrågan.": "The request is too large.",
  "Ogiltig JSON.": "Invalid JSON.",
  "Metoden tillåts inte.": "The method is not allowed.",
  "Inte inloggad.": "Not logged in.",
  "Inte inloggad som admin.": "Not logged in as admin.",
  "Ogiltig eller saknad nyckel.": "Invalid or missing key.",
  "Förväntade JSON.": "Expected JSON.",
  "Serverfel.": "Server error.",
  // Intervals.icu
  "Kunde inte nå Intervals.icu just nu. Försök igen om en stund.": "Could not reach Intervals.icu right now. Try again in a while.",
  "Intervals.icu avvisade uppgifterna. Kontrollera API-nyckel och athlete-ID på profilsidan.": "Intervals.icu rejected the details. Check the API key and athlete ID on the profile page.",
  "Intervals.icu svarade med ett fel. Försök igen om en stund.": "Intervals.icu answered with an error. Try again in a while.",
  "Intervals.icu gav ett svar som appen inte förstod.": "Intervals.icu gave an answer the app did not understand.",
};

/** What is checked in a value ("Ogiltigt värde: <what>"). */
export const WHAT_EN: Record<string, string> = {
  "favorit": "favorite",
  "språk": "language",
  "period": "period",
  "reps kvar": "reps left",
  "athlete-ID (ser ut som i123456)": "athlete ID (looks like i123456)",
  "API-nyckel": "API key",
  "flera pass samma dag": "several workouts on the same day",
  "ansträngning": "effort",
  "ansträngning för uppvärmningen": "effort for the warm-up",
  "aktivitet": "activity",
  "sorts test": "type of test",
  "resultat": "result",
  "träningsmål": "training goal",
  "datum": "date",
  "kroppsvikt": "body weight",
  "minuter (1 till 60)": "minutes (1 to 60)",
  "minuter": "minutes",
  "starttid": "start time",
  "uppvärmning": "warm-up",
  "styrkans starttid": "strength start time",
  "uppvärmningens längd i minuter": "length of the warm-up in minutes",
  "uppvärmningens starttid": "start time of the warm-up",
  "övning": "exercise",
  "övningar": "exercises",
  "reps": "reps",
  "kg": "kg",
  "set": "sets",
  "procent av max": "percent of max",
  "standardprocent av max": "default percent of max",
  "namn på passet": "name of the workout",
  "svenskt namn": "Swedish name",
  "to (skriv ÅÅÅÅ-MM-DD)": "to (write YYYY-MM-DD)",
  "from (skriv ÅÅÅÅ-MM-DD)": "from (write YYYY-MM-DD)",
  "from får inte vara efter to": "from must not be after to",
};

/** Messages with a number or a name in them. */
const PATTERNS: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^För många försök\. Försök igen om (\d+) min\.$/, (m) => `Too many attempts. Try again in ${m[1]} min.`],
  [/^För många anrop\. Försök igen om (\d+) sekunder\.$/, (m) => `Too many calls. Try again in ${m[1]} seconds.`],
  [/^Ogiltigt värde: (.+)$/, (m) => `Invalid value: ${WHAT_EN[m[1]] ?? m[1]}`],
];

/** The message in the language of the user. A message that is not known is returned as it is (the test makes sure none are missing). */
export function translateMessage(sv: string, lang: Lang): string {
  if (lang === "sv") return sv;
  const whole = MESSAGES_EN[sv];
  if (whole !== undefined) return whole;
  for (const [re, make] of PATTERNS) {
    const m = re.exec(sv);
    if (m) return make(m);
  }
  return sv;
}

/** True when the message has an English version. */
export const hasEnglishMessage = (sv: string): boolean => translateMessage(sv, "en") !== sv || sv === "Serverfel.";
