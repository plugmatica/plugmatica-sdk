import { parseArgs } from "node:util";

import {
  PLUGIN_BUILD_CLI_ALIASES,
  PLUGIN_BUILD_CLI_NAME,
  PLUGIN_BUILD_CLI_SPEC,
  type PluginBuildCliCommandSpec,
} from "./spec";

export type ParsedPluginBuildCliCommand = {
  spec: PluginBuildCliCommandSpec;
  options: Record<string, string>;
  positionals: string[];
};

function commandUsage(spec: PluginBuildCliCommandSpec): string {
  const positionals = (spec.positionals ?? [])
    .map((item) => (item.required ? `<${item.name}>` : `[${item.name}]`))
    .join(" ");
  return [PLUGIN_BUILD_CLI_NAME, ...spec.path, positionals, "[options]"]
    .filter(Boolean)
    .join(" ");
}

function commandOptions(spec: PluginBuildCliCommandSpec) {
  return Object.fromEntries(
    (spec.options ?? []).map((option) => [
      option.name,
      {
        type: option.type,
      },
    ]),
  );
}

function validateParsedCommand(
  spec: PluginBuildCliCommandSpec,
  options: Record<string, string>,
  positionals: string[],
): void {
  const positionalSpec = spec.positionals ?? [];
  const requiredPositionals = positionalSpec.filter(
    (item) => item.required,
  ).length;
  if (positionals.length < requiredPositionals) {
    const missing = positionalSpec[positionals.length];
    throw new Error(
      `Missing ${missing ? `<${missing.name}>` : "required positional argument"}.\nUsage: ${commandUsage(spec)}`,
    );
  }
  if (positionals.length > positionalSpec.length) {
    throw new Error(
      `Unexpected positional argument '${positionals[positionalSpec.length]}'.\nUsage: ${commandUsage(spec)}`,
    );
  }

  for (const option of spec.options ?? []) {
    const value = options[option.name];
    if (option.required && !value) {
      throw new Error(
        `Missing --${option.name}.\nUsage: ${commandUsage(spec)}`,
      );
    }
    if (value && option.choices && !option.choices.includes(value)) {
      throw new Error(
        `Invalid --${option.name} '${value}'. Expected one of: ${option.choices.join(", ")}.`,
      );
    }
  }
}

export function resolvePluginBuildCliCommand(argv: string[]): {
  spec: PluginBuildCliCommandSpec;
  rest: string[];
} {
  const candidates = [...PLUGIN_BUILD_CLI_SPEC].sort(
    (left, right) => right.path.length - left.path.length,
  );
  const matched = candidates.find((candidate) =>
    candidate.path.every((part, index) => argv[index] === part),
  );
  if (matched) return { spec: matched, rest: argv.slice(matched.path.length) };

  // Preserve the Beta shorthand: `plugmatica --manifest ...` is `plugmatica build ...`.
  if (argv.length === 0 || argv[0]?.startsWith("--")) {
    const build = PLUGIN_BUILD_CLI_SPEC.find(
      (command) => command.id === "build",
    );
    if (!build) throw new Error("CLI build command specification is missing.");
    return { spec: build, rest: argv };
  }

  throw new Error(
    `Unknown command '${argv.slice(0, 2).join(" ")}'.\n\n${renderPluginBuildCliRootHelp()}`,
  );
}

export function parsePluginBuildCliCommand(
  spec: PluginBuildCliCommandSpec,
  argv: string[],
): ParsedPluginBuildCliCommand {
  const parsed = parseArgs({
    args: argv,
    options: {
      ...commandOptions(spec),
      help: { type: "boolean" },
    },
    allowPositionals: true,
    strict: true,
  });

  if (parsed.values.help) {
    return { spec, options: { help: "true" }, positionals: parsed.positionals };
  }

  const options: Record<string, string> = {};
  for (const option of spec.options ?? []) {
    const parsedValue = (
      parsed.values as Record<string, string | boolean | undefined>
    )[option.name];
    if (typeof parsedValue === "boolean") {
      if (parsedValue) options[option.name] = "true";
    } else if (typeof parsedValue === "string") {
      options[option.name] = parsedValue;
    } else if (option.defaultValue !== undefined) {
      options[option.name] = String(option.defaultValue);
    }
  }

  validateParsedCommand(spec, options, parsed.positionals);
  return { spec, options, positionals: parsed.positionals };
}

export function renderPluginBuildCliCommandHelp(
  spec: PluginBuildCliCommandSpec,
): string {
  const lines = [commandUsage(spec), "", spec.summary];
  if (spec.description) lines.push("", spec.description);

  if (spec.positionals?.length) {
    lines.push("", "Arguments:");
    for (const positional of spec.positionals) {
      lines.push(
        `  ${positional.required ? `<${positional.name}>` : `[${positional.name}]`}  ${positional.description}`,
      );
    }
  }

  if (spec.options?.length) {
    lines.push("", "Options:");
    for (const option of spec.options) {
      const value =
        option.type === "string" ? ` <${option.valueName ?? "value"}>` : "";
      const suffix = [
        option.required ? "required" : null,
        option.defaultValue !== undefined
          ? `default: ${String(option.defaultValue)}`
          : null,
        option.choices?.length ? `choices: ${option.choices.join("|")}` : null,
      ].filter(Boolean);
      lines.push(
        `  --${option.name}${value}  ${option.description}${suffix.length ? ` (${suffix.join("; ")})` : ""}`,
      );
    }
  }
  lines.push("  --help  Show this command help.");

  if (spec.examples?.length) {
    lines.push("", "Examples:");
    for (const example of spec.examples) lines.push(`  ${example}`);
  }
  return `${lines.join("\n")}\n`;
}

export function renderPluginBuildCliRootHelp(): string {
  const lines = [
    `${PLUGIN_BUILD_CLI_NAME} <command> [options]`,
    "",
    "Build, validate, inspect and scaffold Plugmatica plugins.",
    "",
    "Commands:",
  ];
  for (const command of PLUGIN_BUILD_CLI_SPEC) {
    lines.push(`  ${command.path.join(" ")}  ${command.summary}`);
  }
  lines.push(
    "",
    `Aliases: ${PLUGIN_BUILD_CLI_ALIASES.join(", ")}`,
    `Run '${PLUGIN_BUILD_CLI_NAME} <command> --help' for command options.`,
  );
  return `${lines.join("\n")}\n`;
}
