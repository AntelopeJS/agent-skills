/** @typedef {import("./executors.mjs").Invocation} Invocation */
/** @typedef {import("./matrix.mjs").MatrixEntry} MatrixEntry */
/** @typedef {import("./model.mjs").ModelRequest} ModelRequest */

/**
 * The files `codex exec` writes its reply to and reads its schema from.
 * @typedef {object} CodexFiles
 * @property {string} out
 * @property {string} schema
 */

const CODEX_ENV_RE =
  /^(?:PATH|USER|LANG|LC_\w+|TERM|TMPDIR|SSL_CERT_(?:FILE|DIR)|(?:HTTPS?|ALL|NO)_PROXY)$/i;
/** The arguments that leave a Codex model no list of skills and no tool to run a command, open a file, start an agent or reach the web. */
const CODEX_BARE = [
  ...["shell_tool", "unified_exec", "view_image"].flatMap((feature) => [
    "--disable",
    feature,
  ]),
  ...[
    "agents.enabled=false",
    'web_search="disabled"',
    "skills.include_instructions=false",
  ].flatMap((setting) => ["--config", setting]),
];

/**
 * The environment `codex exec` runs in: what the CLI needs of `env`, and a
 * home of its own, since it also reads the skills of `~/.agents/skills`.
 * @param {NodeJS.ProcessEnv} env
 * @param {string} codexHome
 * @returns {NodeJS.ProcessEnv}
 */
export function codexEnv(env, codexHome) {
  const kept = Object.entries(env).filter(([name]) => CODEX_ENV_RE.test(name));
  return {
    ...Object.fromEntries(kept),
    HOME: codexHome,
    CODEX_HOME: codexHome,
  };
}

/**
 * The prompt `codex exec` gets: Codex has no system prompt option.
 * @param {ModelRequest} request
 * @returns {string}
 */
export function codexPrompt(request) {
  return [
    `<instructions>\n${request.system.trim()}\n</instructions>`,
    `<request>\n${request.user}\n</request>`,
    "Reply with the final answer as plain text only. Do not run commands or read files.",
  ].join("\n\n");
}

/**
 * The `codex exec` call for one request, as a command line and its stdin.
 * @param {MatrixEntry} entry
 * @param {ModelRequest} request
 * @param {CodexFiles} files
 * @returns {Invocation}
 */
export function codexInvocation(entry, request, files) {
  return {
    args: [
      "exec",
      "--ignore-user-config",
      "--ignore-rules",
      "--ephemeral",
      "--skip-git-repo-check",
      "--sandbox",
      "read-only",
      ...CODEX_BARE,
      "--output-last-message",
      files.out,
      ...(entry.model ? ["--model", entry.model] : []),
      ...(entry.effort
        ? ["--config", `model_reasoning_effort="${entry.effort}"`]
        : []),
      ...(request.schema ? ["--output-schema", files.schema] : []),
      "-",
    ],
    input: codexPrompt(request),
  };
}
