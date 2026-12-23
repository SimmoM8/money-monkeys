import { createRequire } from "node:module";
import { extractAuthor, resolveAuthor } from "./author";
import { OBLIGATION_ERRORS, createFinanceRepository, swedenToday, DocumentConflictError, DOCUMENT_CONFLICT, DOCUMENT_INVALID, DOCUMENT_BATCH_CONFLICT, DOCUMENT_FAILURE, DOCUMENT_NOT_FOUND, DOCUMENT_RANGE_ERROR } from "@money-monkeys/core";
import { parseArgs, HELP } from "./args";
import { parseV2, executeV2, V2_HELP, debtWriteError, type V2Command } from "./v2";
import { executeFinance, type Result } from "./commands";
import { renderResult, renderError, installPipeHandler } from "./output";
import { authClient, login, logout, restore } from "./auth";
import { configDirectory, readConfig, withSessionLock } from "./session-store";

// Never emit raw SDK, filesystem or network errors: they can contain credentials.
const SAFE_ERRORS = new Set<string>([
  "Invalid spend decision.", "Invalid transfer pair.", "Transaction already has a confirmed link.", "Invalid Klarna invoice mirror.", "Invalid author label.", "Spend decision failed. Check values, permissions and migration.",
  "Accountant assumptions or bulk changes are required.", "Invalid accountant batch.", "Accountant revision changed. Reload and retry.", "Invoice assumption already exists. Revise or withdraw it.", "Category keys are immutable.", "Accountant write failed. Check values, permissions and migration.",
  ...OBLIGATION_ERRORS,
  DOCUMENT_CONFLICT, DOCUMENT_INVALID, DOCUMENT_BATCH_CONFLICT, DOCUMENT_FAILURE, DOCUMENT_NOT_FOUND, DOCUMENT_RANGE_ERROR, "Authentication required.", "Could not read document JSON file.",
  "CLI config directory must be owned by you and have mode 700.",
  "Could not open private CLI file.", "CLI files must be owned by you, regular files with mode 600.",
  "Invalid private CLI file.", "Invalid CLI configuration or session.",
  "Configure a Supabase URL and sb_publishable_ key using env or config.json. Secret keys are not accepted.",
  "Invalid Supabase project URL.", "Use an HTTPS hosted Supabase project URL without a path.",
  "Invalid stored session. Remove it locally and sign in again.",
  "CLI session is locked. Finish the other command before retrying.",
  "CLI session lock expired. Retry after the other command finishes.",
  "Interactive login requires a terminal. Use --refresh-token for noninteractive login.", "Login cancelled.",
  "Provide the refresh token via a secure stdin pipe or environment, not argv.", "Invalid refresh token input.",
  "Session owner changed. Sign in again.", "Could not verify the authenticated user. Sign in again.",
  "Already signed in locally. Log out before starting another session.",
  "Refresh-token login failed. Obtain a fresh token securely.", "Enter a valid email address.",
  "Password is required.", "Sign-in failed. Check your credentials.",
  "Not signed in. Run money-monkeys login.",
  "Saved session belongs to another Supabase project. Restore the original config before logout.",
  "Saved session belongs to another project. Restore the original config before logout.",
  "Could not refresh session. Check connectivity or sign in again.",
  "Local session removed, but server revocation could not be confirmed.",
  "Catalog record not found.", "Could not load categories, subscriptions or debts. Check the v1.1 migration.",
  "Could not save catalog record. Check category keys and values.", "Catalog record changed elsewhere. Refresh and retry.",
  "Remaining balance cannot exceed original amount.", "Due day must be 1–31.",
  "Could not load managed finances. Check the v1.2 migration.", "Pay day must be 1–31.",
  "Use forecast --until next-income without --months.", "Certain one-off income requires an expected date.", "Runway evidence unavailable. Apply the v2.6.0 migration.",
  "Forecast months must be an integer from 1 to 120.", "Forecast exceeds the supported calendar range.",
  "Could not load balance. Check the v1.3 migration.", "Could not save balance.", "Invalid monetary amount.",
  "Due days must be an integer from 0 to 366.", "Payday exceeds the supported calendar range.",
  "Core finance deletion is not allowed from the CLI.", "Data operation failed. Check permissions, values and migration.",
  "Record not found.", "Bank function failed. Check configuration and connection status.", "Category not found or ambiguous.",
  "Review item not found.", "Review item changed. Refresh.", "No counterparty to save as rule.", "Conflicting existing rule.",
  "Could not save rule.", "Invalid rule.", "Suggestion no longer available.", "Could not accept suggestion.",
  "Reconciliation changed or could not be saved. Refresh and retry.",
  "Reconciliation decision could not be saved. Check members, amounts and current status.",
  "A reconciliation note is required (1–2000 characters).", "Invalid month.",
  "Bill not found.", "Transaction not found.", "Active bill occurrence not found.",
  "Could not load bills.", "Could not load transactions.", "Could not add the bill.",
  "Could not edit bill. A schedule with payments cannot change its due date or recurrence.",
  "Bill changed elsewhere. Refresh and retry.",
  "Could not delete bill. Cancel a schedule with linked payments instead.",
  "Could not load debt payments. Apply the v2.10.0 migration.", "Could not load debt items. Apply the v2.10.0 migration.",
  "Could not load income overrides. Apply the v2.11.0 migration.", "Could not load invoice period resolutions. Apply the v2.11.0 migration.",
  "Invalid invoice period resolution.", "Invoice evidence already exists for this period.", "Invalid income override.",
  "Maximum income cannot be below the baseline amount.",
  "Could not add transaction.", "Could not delete transaction.", "Transaction changed elsewhere. Refresh and retry.",
  "Bill or payments changed elsewhere. Refresh and retry.",
  "Payment must be positive and no greater than the outstanding amount.",
  "Amount exceeds the supported integer range.",
]);

function safeError(reason: unknown): string {
  return reason instanceof Error && SAFE_ERRORS.has(reason.message)
    ? reason.message : reason instanceof Error && /^(Invalid debt batch:|Invalid debt settlement:|Invalid bill settlement:)/.test(reason.message)?debtWriteError(reason.message): "Command failed. Check your configuration and connection; refresh before retrying a write.";
}

export async function main(argv: string[]): Promise<void> {
  installPipeHandler(process.stdout);
  const json = argv.includes("--json");
  const fail = (message: string) => {
    (json ? process.stdout : process.stderr).write(renderError(message, json) + "\n");
    process.exitCode = 1;
  };
  let parsed;
  let extended: V2Command | null;
  let authorFlag:string|undefined;
  try {
    const extracted=extractAuthor(argv);argv=extracted.args;authorFlag=extracted.author;
    if(argv.filter(a=>a!=="--json").join(" ")==="version"){
      const version=(createRequire(import.meta.url)("../package.json") as {version:string}).version;
      process.stdout.write((json?JSON.stringify({ok:true,command:"version",data:{version}}):version)+"\n");return;
    }
    extended = parseV2(argv); parsed = extended ? null : parseArgs(argv);
  }
  catch (reason) {
    // All parser errors are fixed messages with no user-provided values.
    fail(reason instanceof Error ? reason.message : "Invalid arguments.");
    return;
  }
  try {
    const command = parsed?.command;
    if (!command && !extended) throw new Error("Invalid arguments.");
    if (command?.kind === "help") {
      process.stdout.write(renderResult({ kind: "help", data: { usage: HELP + "\n" + V2_HELP } }, json) + "\n");
      return;
    }
    const directory = configDirectory();
    const result = await withSessionLock(directory, async (): Promise<Result> => {
      const config = await readConfig(directory, process.env);
      const client = authClient(config,resolveAuthor(authorFlag,process.env.MONEY_MONKEYS_AUTHOR,config.author));
      if (command?.kind === "login") {
        const user = await login(client, config, directory, command.refreshToken);
        return { kind: "login", data: { userId: user.id, email: user.email ?? null } };
      }
      if (command?.kind === "logout") {
        await logout(client, config, directory);
        return { kind: "logout", data: { signedOut: true } };
      }
      const user = await restore(client, config, directory);
      if (command?.kind === "whoami") {
        return { kind: "whoami", data: { userId: user.id, email: user.email ?? null } };
      }
      if (extended) return { kind: "extended", data: { command: extended.kind, result: await executeV2(extended, client, user.id, swedenToday()) } };
      if (!command) throw new Error("Invalid arguments.");
      return executeFinance(command, createFinanceRepository(client, user.id), swedenToday());
    });
    process.stdout.write(renderResult(result, json) + "\n");
  } catch (reason) {
    if(reason instanceof DocumentConflictError && json){
      process.stdout.write(JSON.stringify({ok:false,error:DOCUMENT_CONFLICT,conflicts:reason.conflicts})+"\n");process.exitCode=1;
    }else fail(safeError(reason));
  }
}
