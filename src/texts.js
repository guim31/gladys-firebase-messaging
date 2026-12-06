// -----------------------------------------------------------------------------
// Texts the integration sends to Gladys outside the widget (src/widgets.js):
// connection status, action reports, errors, the title of Gladys messages,
// the line replacing a dropped image. Four languages, the four of the Gladys
// interface; German says "du", Spanish "usted". test/i18n.test.js checks
// every table.
// -----------------------------------------------------------------------------

import { ERROR_KINDS } from './fcm/errors.js';

export const LANGUAGE_FALLBACK = 'en';

export const pick = (text, language) => text[language] ?? text[LANGUAGE_FALLBACK];

/** Applies `render` to each language of a table of functions or texts. */
export const each = (table, render) =>
  Object.fromEntries(Object.entries(table).map(([lang, value]) => [lang, render(value, lang)]));

/**
 * A failed user action: Gladys shows in red what a handler throws, in green
 * what it returns. The message is the multi-language object of the report.
 */
export class ActionFailure extends Error {
  constructor(text) {
    super(text.en);
    this.message = text;
  }
}

// Title of the notifications carrying a Gladys message.
export const GLADYS_TITLE = { en: 'Gladys', fr: 'Gladys', de: 'Gladys', es: 'Gladys' };

// Body of the dry-run message of the "Check" action (never delivered).
export const CHECK_BODY = {
  en: 'Check from Gladys',
  fr: 'Vérification depuis Gladys',
  de: 'Prüfung aus Gladys',
  es: 'Comprobación desde Gladys',
};

// Appended to a Gladys message whose camera image could not follow.
export const IMAGE_DROPPED = {
  en: 'Image not sent: FCM only takes the address of an image.',
  fr: "Image non transmise : FCM ne prend que l'adresse d'une image.",
  de: 'Bild nicht gesendet: FCM nimmt nur die Adresse eines Bildes an.',
  es: 'Imagen no enviada: FCM solo admite la dirección de una imagen.',
};

// One short explanation per error kind (src/fcm/errors.js). `%s` is the
// detail: a field, a name, the words of Google.
export const ERROR_TEXT = {
  [ERROR_KINDS.NOT_CONFIGURED]: {
    en: 'no service account: paste its JSON in the configuration',
    fr: 'aucun compte de service : collez son JSON dans la configuration',
    de: 'kein Dienstkonto: Füge sein JSON in der Konfiguration ein',
    es: 'no hay cuenta de servicio: pegue su JSON en la configuración',
  },
  [ERROR_KINDS.INVALID_JSON]: {
    en: 'the service account is not valid JSON: paste the whole file',
    fr: "le compte de service n'est pas du JSON valide : collez le fichier entier",
    de: 'das Dienstkonto ist kein gültiges JSON: Füge die ganze Datei ein',
    es: 'la cuenta de servicio no es un JSON válido: pegue el archivo completo',
  },
  [ERROR_KINDS.NOT_SERVICE_ACCOUNT]: {
    en: 'this JSON is not a service account key (%s)',
    fr: "ce JSON n'est pas une clé de compte de service (%s)",
    de: 'dieses JSON ist kein Dienstkonto-Schlüssel (%s)',
    es: 'este JSON no es una clave de cuenta de servicio (%s)',
  },
  [ERROR_KINDS.INVALID_PRIVATE_KEY]: {
    en: 'the private key of the service account cannot be read',
    fr: 'la clé privée du compte de service est illisible',
    de: 'der private Schlüssel des Dienstkontos ist nicht lesbar',
    es: 'la clave privada de la cuenta de servicio no se puede leer',
  },
  [ERROR_KINDS.INVALID_RECIPIENTS]: {
    en: 'the recipient list has an unreadable or repeated entry: %s',
    fr: 'la liste des destinataires a une entrée illisible ou en double : %s',
    de: 'die Empfängerliste hat einen unlesbaren oder doppelten Eintrag: %s',
    es: 'la lista de destinatarios tiene una entrada ilegible o repetida: %s',
  },
  [ERROR_KINDS.KEY_REFUSED]: {
    en: 'Google refuses the service account (%s): generate a new key',
    fr: 'Google refuse le compte de service (%s) : générez une nouvelle clé',
    de: 'Google lehnt das Dienstkonto ab (%s): Erzeuge einen neuen Schlüssel',
    es: 'Google rechaza la cuenta de servicio (%s): genere una clave nueva',
  },
  [ERROR_KINDS.CLOCK_SKEW]: {
    en: 'Google refuses the key because the clock of the Gladys machine is wrong',
    fr: "Google refuse la clé car l'horloge de la machine Gladys est fausse",
    de: 'Google lehnt den Schlüssel ab, weil die Uhr des Gladys-Rechners falsch geht',
    es: 'Google rechaza la clave porque el reloj de la máquina de Gladys no está en hora',
  },
  [ERROR_KINDS.API_DISABLED]: {
    en: 'the Firebase Cloud Messaging API is disabled in this Google Cloud project',
    fr: "l'API Firebase Cloud Messaging est désactivée dans ce projet Google Cloud",
    de: 'die Firebase-Cloud-Messaging-API ist in diesem Google-Cloud-Projekt deaktiviert',
    es: 'la API Firebase Cloud Messaging está desactivada en este proyecto de Google Cloud',
  },
  [ERROR_KINDS.PERMISSION_DENIED]: {
    en: 'the service account may not send messages in this project',
    fr: "le compte de service n'a pas le droit d'envoyer de messages dans ce projet",
    de: 'das Dienstkonto darf in diesem Projekt keine Nachrichten senden',
    es: 'la cuenta de servicio no puede enviar mensajes en este proyecto',
  },
  [ERROR_KINDS.UNKNOWN_RECIPIENT]: {
    en: '"%s" is neither a recipient of the list nor a token',
    fr: "« %s » n'est ni un destinataire de la liste ni un jeton",
    de: '„%s“ ist weder ein Empfänger der Liste noch ein Token',
    es: '«%s» no es un destinatario de la lista ni un token',
  },
  [ERROR_KINDS.UNREGISTERED]: {
    en: 'the token of %s is no longer registered: copy the new one from the app',
    fr: "le jeton de %s n'est plus enregistré : recopiez le nouveau depuis l'appli",
    de: 'das Token von %s ist nicht mehr registriert: Kopiere das neue aus der App',
    es: 'el token de %s ya no está registrado: copie el nuevo desde la aplicación',
  },
  [ERROR_KINDS.INVALID_RECIPIENT]: {
    en: 'FCM does not take the token of %s',
    fr: 'FCM refuse le jeton de %s',
    de: 'FCM nimmt das Token von %s nicht an',
    es: 'FCM no acepta el token de %s',
  },
  [ERROR_KINDS.WRONG_PROJECT]: {
    en: 'the token of %s belongs to another Firebase project',
    fr: 'le jeton de %s appartient à un autre projet Firebase',
    de: 'das Token von %s gehört zu einem anderen Firebase-Projekt',
    es: 'el token de %s pertenece a otro proyecto de Firebase',
  },
  [ERROR_KINDS.THIRD_PARTY_AUTH]: {
    en: 'Apple or the browser refuses the credentials of the project (APNs key, web push)',
    fr: 'Apple ou le navigateur refuse les identifiants du projet (clé APNs, web push)',
    de: 'Apple oder der Browser lehnt die Zugangsdaten des Projekts ab (APNs-Schlüssel, Web-Push)',
    es: 'Apple o el navegador rechaza las credenciales del proyecto (clave APNs, web push)',
  },
  [ERROR_KINDS.EMPTY_MESSAGE]: {
    en: 'the message is empty: fill in a title, a text or data',
    fr: 'le message est vide : remplissez un titre, un texte ou des données',
    de: 'die Nachricht ist leer: Fülle einen Titel, einen Text oder Daten aus',
    es: 'el mensaje está vacío: rellene un título, un texto o datos',
  },
  [ERROR_KINDS.INVALID_DATA]: {
    en: 'the data cannot be read or uses a reserved key: %s',
    fr: 'les données sont illisibles ou utilisent une clé réservée : %s',
    de: 'die Daten sind unlesbar oder verwenden einen reservierten Schlüssel: %s',
    es: 'los datos no se pueden leer o usan una clave reservada: %s',
  },
  [ERROR_KINDS.INVALID_IMAGE]: {
    en: 'the image must be an https:// address',
    fr: "l'image doit être une adresse https://",
    de: 'das Bild muss eine https://-Adresse sein',
    es: 'la imagen debe ser una dirección https://',
  },
  [ERROR_KINDS.TOO_LARGE]: {
    en: 'the message is over 4 KB, the limit of FCM',
    fr: 'le message dépasse 4 Ko, la limite de FCM',
    de: 'die Nachricht ist größer als 4 KB, die Grenze von FCM',
    es: 'el mensaje supera 4 KB, el límite de FCM',
  },
  [ERROR_KINDS.REFUSED]: {
    en: 'message refused by FCM: %s',
    fr: 'message refusé par FCM : %s',
    de: 'Nachricht von FCM abgelehnt: %s',
    es: 'mensaje rechazado por FCM: %s',
  },
  [ERROR_KINDS.DAILY_LIMIT]: {
    en: 'daily cap of the configuration reached: nothing sent',
    fr: 'plafond quotidien de la configuration atteint : rien envoyé',
    de: 'Tageslimit der Konfiguration erreicht: nichts gesendet',
    es: 'límite diario de la configuración alcanzado: no se envió nada',
  },
  [ERROR_KINDS.THROTTLED]: {
    en: 'FCM refuses more messages for now: try again later',
    fr: "FCM refuse d'autres messages pour l'instant : réessayez plus tard",
    de: 'FCM nimmt gerade keine weiteren Nachrichten an: Versuche es später erneut',
    es: 'FCM no acepta más mensajes por ahora: inténtelo más tarde',
  },
  [ERROR_KINDS.UNAVAILABLE]: {
    en: 'Google is temporarily unavailable: nothing sent',
    fr: 'Google est momentanément indisponible : rien envoyé',
    de: 'Google ist vorübergehend nicht verfügbar: nichts gesendet',
    es: 'Google no está disponible por el momento: no se envió nada',
  },
  [ERROR_KINDS.UNREACHABLE]: {
    en: 'Google unreachable: nothing sent',
    fr: 'Google injoignable : rien envoyé',
    de: 'Google nicht erreichbar: nichts gesendet',
    es: 'Google inaccesible: no se envió nada',
  },
  [ERROR_KINDS.UNCERTAIN]: {
    en: 'no answer from FCM: the message may have gone, not sent again',
    fr: "pas de réponse de FCM : le message est peut-être parti, il n'est pas renvoyé",
    de: 'keine Antwort von FCM: Die Nachricht ist vielleicht raus, sie wird nicht erneut gesendet',
    es: 'sin respuesta de FCM: puede que el mensaje haya salido, no se reenvía',
  },
};

// Reports of the scene action (failures), the "Check" action and the widget button.
export const REPORT_TEXT = {
  en: {
    failed: (error) => `Not sent: ${error}.`,
    checked: (lines) => `Key accepted by Google. ${lines}`,
    noRecipient: 'No recipient in the list yet.',
    ok: 'OK',
    checkFailed: (error) => `Check failed: ${error}.`,
  },
  fr: {
    failed: (error) => `Non envoyé : ${error}.`,
    checked: (lines) => `Clé acceptée par Google. ${lines}`,
    noRecipient: 'Aucun destinataire dans la liste pour l’instant.',
    ok: 'OK',
    checkFailed: (error) => `Vérification impossible : ${error}.`,
  },
  de: {
    failed: (error) => `Nicht gesendet: ${error}.`,
    checked: (lines) => `Schlüssel von Google akzeptiert. ${lines}`,
    noRecipient: 'Noch kein Empfänger in der Liste.',
    ok: 'OK',
    checkFailed: (error) => `Prüfung fehlgeschlagen: ${error}.`,
  },
  es: {
    failed: (error) => `No enviado: ${error}.`,
    checked: (lines) => `Clave aceptada por Google. ${lines}`,
    noRecipient: 'Todavía no hay ningún destinatario en la lista.',
    ok: 'OK',
    checkFailed: (error) => `Comprobación fallida: ${error}.`,
  },
};

/** The explanation of an error, in one language (an unknown error: its own message). */
export function errorText(error, language) {
  const table = ERROR_TEXT[error?.kind];
  if (!table) {
    return String(error?.message ?? error);
  }
  const detail = error.detail || '?';
  return pick(table, language).replace('%s', () => detail);
}

/** The explanation in the four languages: the connection status, an action failure. */
export const errorTexts = (error) =>
  Object.fromEntries(Object.keys(REPORT_TEXT).map((lang) => [lang, errorText(error, lang)]));
