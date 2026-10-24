# Local Scout integrations

One payload lives at `integrations/scout/skills/scout/`; Codex and Claude Code use their own manifests around it. The payload contains no MCP server, hooks, tool permission grants, provider overrides or repository execution scripts. Engine installation remains separate. Keep the Scout checkout accessible and invoke its absolute `src/scout.ts` path if `scout` is not on PATH.

The architecture follows HyperFrames' separation of skills, executable CLI/engine, shared local project files and an optional browser interface, as described in its [developer overview](https://hyperframes.heygen.com/developers/overview), [CLI reference](https://hyperframes.heygen.com/packages/cli), [plugin guide](https://hyperframes.heygen.com/guides/plugins) and [repository](https://github.com/heygen-com/hyperframes). Scout reuses its own testing engine; no video functionality or cloud service is introduced.

## Codex

Current official guidance supports a portable root `plugin.json`, automatically discovered `skills/`, and an optional `.codex-plugin/plugin.json` compatibility overlay. Scout supplies both, with a local marketplace at `integrations/.agents/plugins/marketplace.json`. The manifests use paths internal to the package. See [official packaging and local marketplace instructions](https://developers.openai.com/plugins/build/plugins) and [skills](https://developers.openai.com/plugins/concepts/skills).

To test without changing your normal configuration, run from the Scout checkout:

```sh
scout_codex_test_home=$(mktemp -d /tmp/scout-codex-XXXXXX)
CODEX_HOME="$scout_codex_test_home" codex plugin marketplace add "$PWD/integrations" --json
CODEX_HOME="$scout_codex_test_home" codex plugin list --available --json
CODEX_HOME="$scout_codex_test_home" codex plugin add scout@scout-local --json
CODEX_HOME="$scout_codex_test_home" codex plugin list --json
```

This registers and installs only inside that temporary home. It has no credentials, so these commands test package discovery/install, not model invocation. Codex may warn that it will not create helper aliases under `/tmp`; package operations still work. For a deliberate normal installation, omit the temporary `CODEX_HOME` prefix from those commands. Supported desktop surfaces can also add this local marketplace and select Scout in their Plugins Directory. Reload/start a fresh host conversation and invoke `$scout` or select the namespaced Scout skill shown by the host. Do not copy an isolated browser tester's auth/config into the plugin test home.

## Claude Code

Claude uses `.claude-plugin/plugin.json` and root `skills/`. Its manifest is separate from Codex's; Codex presentation/path settings are not copied into it. The marketplace is `integrations/.claude-plugin/marketplace.json`. See the official [plugin overview](https://code.claude.com/docs/en/plugins), [manifest reference](https://code.claude.com/docs/en/plugins-reference) and [skill documentation](https://code.claude.com/docs/en/skills).

From Scout:

```sh
claude plugin validate --strict ./integrations/scout
claude plugin validate --strict ./integrations
claude --plugin-dir "$PWD/integrations/scout"
```

The last command loads the local directory for that session without installing it globally. Invoke `/scout:scout`. To install deliberately through Claude's plugin manager, add the local `integrations` directory as a marketplace and select `scout@scout-local`. Plugin loading does not install Codex, and Claude orchestration still needs Scout's supported Codex testing runtime.

Claude's validator distinguishes local loading from public directory submission. Local manifest validation passes. Public directory checks report the repository's unresolved license and missing listing icon; public release is outside this task, and no license is invented.

## Conversational requests

- “Use Scout to inspect this app and propose browser tests for checkout and order ownership. Ask only about requirements the repository does not establish.”
- “Use our existing Scout project. Show the concrete goals, setup, effects and checks before asking me to approve their exact revisions.”
- “Run the browser tasks I approved, then report confirmed failures, inconclusive results and omitted coverage with evidence links.”
- “Read the task edits I made in the workbench, update the draft using its current revision, and show it for review again.”
- “Cancel Scout job ID and open the evidence collected so far.”

## Verification and limits

`node --test tests/plugins.test.ts` checks shared payload identity, marketplace paths and contained references. The bundled skill validator also accepts `skills/scout`. Codex 0.164.0 discovered, installed and enabled the package in a temporary home; Claude Code 2.1.310 passed strict local plugin and marketplace validation. No normal global agent configuration was changed. No paid conversation was invoked for either host; interactive skill behavior and desktop directory UI have not been live-accepted. These package checks do not expand the engine's validated tester-version list.
