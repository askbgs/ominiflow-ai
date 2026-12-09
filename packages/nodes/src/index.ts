import { NodeRegistry } from "@ominiflow/workflow-engine";
import { triggerNodes } from "./triggers";
import { logicNodes } from "./logic";
import { dataNodes } from "./data";
import { apiNodes } from "./api";
import { databaseNodes } from "./database";
import { aiNodes } from "./ai";
import { credentialTypes } from "./credentials";
import { fileNodes } from "./files";
import { googleSheets, googleSheetsTrigger } from "./google/sheets";
import { googleDrive, googleDriveTrigger } from "./google/drive";
import { gmail, gmailTrigger } from "./google/gmail";
import { googleCalendar } from "./google/calendar";

export const googleNodes = [googleSheets, googleSheetsTrigger, googleDrive, googleDriveTrigger, gmail, gmailTrigger, googleCalendar];

export { scheduleToCron } from "./triggers";
export { fetchVia } from "./ai";
export { applyHttpAuth, credentialTypes } from "./credentials";
export { parseCsv } from "./data";
export { sniffMime, parseDataUri, decodeBase64, extensionFor } from "./files";
export { buildStatement, quoteIdent } from "./db/driver";
export { GOOGLE_SERVICES, scopesFor, authorizationUrl, exchangeAuthCode, oauthClient, serviceAccountAssertion, googleAccessToken } from "./google/auth";
export { rowsToItems, columnLetter, spreadsheetId, sheetRange } from "./google/sheets";
export { buildRawMessage, simplifyMessage } from "./google/gmail";
export { multipartBody, driveId } from "./google/drive";
export { eventTime } from "./google/calendar";

/** All built-in nodes. Add a module here to ship a new integration — the engine needs no changes. */
export const builtinNodes = [...triggerNodes, ...logicNodes, ...dataNodes, ...apiNodes, ...databaseNodes, ...aiNodes, ...fileNodes, ...googleNodes];

let singleton: NodeRegistry | null = null;

export function createRegistry(): NodeRegistry {
  const r = new NodeRegistry();
  for (const n of builtinNodes) r.register(n);
  for (const c of credentialTypes) r.registerCredentialType(c);
  return r;
}

export function getRegistry(): NodeRegistry {
  singleton ??= createRegistry();
  return singleton;
}
