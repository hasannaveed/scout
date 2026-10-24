#!/usr/bin/env node
import { runAgentCLI } from './agent-cli.ts';
await runAgentCLI(process.argv.slice(2));
