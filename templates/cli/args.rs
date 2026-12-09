//! rustify cli args v1 — the Rust half of templates/cli.
//! The rustify argument standard: see docs/cli-arguments.md in rustify.
//!
//! Reads a command line by the tables in `cli_spec.rs`, which
//! `cli-spec.mjs rust` writes from the project's cli.json, with clap, and
//! answers --help and usage errors in cli.json's words, never in clap's.
//! args.ts is the TypeScript half, the same with node's util.parseArgs; the
//! parity cases that `cli-spec.mjs cases` writes hold the two together.
//!
//! ```toml
//! # Cargo.toml: no help, usage, colour or suggestions of clap's own
//! clap = { version = "4", default-features = false, features = ["std", "error-context"] }
//! ```
//!
//! ```ignore
//! mod args;
//! mod cli_spec;
//!
//! match args::parse(&cli_spec::SPEC, &words) {
//!     Some(args::Outcome::Print(print)) => std::process::exit(print.print()),
//!     Some(args::Outcome::Run(got)) => match got.command {
//!         "greet" => greet(got.value("name"), got.flag("verbose"), &got.args),
//!         …
//!     },
//!     // Something this file does not know how to answer: hand it back.
//!     None => {}
//! }
//! ```
//!
//! Errors are clap's, in the order clap finds them, which is the order of the
//! line; args.ts walks parseArgs's tokens in the same order. clap is set up
//! so that it reads a line as parseArgs does: a value option takes the next
//! word whatever it is (`allow_hyphen_values`), the last of a repeated option
//! wins (`args_override_self`), --help is an ordinary flag, and the arguments
//! are one list whose length is checked here, after --help.

use clap::error::{ContextKind, ContextValue, ErrorKind};
use clap::{Arg as ClapArg, ArgAction, Command};

pub struct Opt {
    pub long: &'static str,
    pub short: Option<char>,
    /// Takes a value.
    pub value: bool,
}

pub struct Arg {
    pub name: &'static str,
    pub required: bool,
    /// Takes every word that is left (only the last one).
    pub many: bool,
}

pub struct Cmd {
    /// "" for a program without commands.
    pub name: &'static str,
    pub help: Option<&'static str>,
    /// Its own options; `Spec::options` come on top.
    pub options: &'static [Opt],
    pub args: &'static [Arg],
}

pub struct Messages {
    pub unknown_command: &'static str,
    pub unknown_option: &'static str,
    pub missing_value: &'static str,
    pub flag_value: &'static str,
    pub missing_argument: &'static str,
    pub extra_argument: &'static str,
}

pub struct Spec {
    pub program: &'static str,
    pub usage_exit: i32,
    pub help: &'static str,
    /// The first word is a command.
    pub dispatch: bool,
    pub options: &'static [Opt],
    pub legacy: &'static [(&'static str, &'static str)],
    pub aliases: &'static [(&'static str, &'static str)],
    pub commands: &'static [Cmd],
    pub messages: Messages,
}

pub enum Value {
    Flag,
    Text(String),
}

/// A command line to run.
pub struct Parsed {
    pub command: &'static str,
    pub values: Vec<(&'static str, Value)>,
    pub args: Vec<String>,
}

impl Parsed {
    pub fn flag(&self, long: &str) -> bool {
        self.values
            .iter()
            .any(|(name, value)| *name == long && matches!(value, Value::Flag))
    }

    pub fn value(&self, long: &str) -> Option<&str> {
        self.values.iter().find_map(|(name, value)| match value {
            Value::Text(text) if *name == long => Some(text.as_str()),
            _ => None,
        })
    }
}

/// The help, or a usage error: what to print, where, and the exit code.
pub struct Print {
    pub text: String,
    pub to_stderr: bool,
    pub code: i32,
}

impl Print {
    /// Prints the text and a newline and returns the exit code. A reader that
    /// has gone away (`| head`) is not an error, as for console.log under bun.
    pub fn print(&self) -> i32 {
        use std::io::Write;
        let line = format!("{}\n", self.text);
        let _ = if self.to_stderr {
            std::io::stderr().write_all(line.as_bytes())
        } else {
            std::io::stdout().write_all(line.as_bytes())
        };
        self.code
    }
}

pub enum Outcome {
    Run(Parsed),
    Print(Print),
}

/// {program}, {command}, {arg} and {help}, filled in in one pass: what was
/// filled in is not read again (as `fill` in args.ts).
pub fn fill(template: &str, program: &str, command: &str, arg: &str, help: &str) -> String {
    let mut out = String::with_capacity(template.len());
    let mut rest = template;
    'next: while let Some(at) = rest.find('{') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        for (name, value) in [
            ("{program}", program),
            ("{command}", command),
            ("{arg}", arg),
            ("{help}", help),
        ] {
            if let Some(after) = rest.strip_prefix(name) {
                out.push_str(value);
                rest = after;
                continue 'next;
            }
        }
        out.push('{');
        rest = &rest[1..];
    }
    out.push_str(rest);
    out
}

// The ids clap knows the help flag and the arguments by. No option can have
// them: an option's long name has no space.
const HELP: &str = " help";
const ARGS: &str = " args";

/// Reads `argv` (the words after the program's name). `None` for what this
/// file cannot answer the way args.ts does: an error of clap's it does not
/// expect. A port that still ships its JavaScript hands that back.
pub fn parse(spec: &'static Spec, argv: &[String]) -> Option<Outcome> {
    let help = |command: Option<&Cmd>| {
        Some(Outcome::Print(Print {
            text: command
                .and_then(|c| c.help)
                .unwrap_or(spec.help)
                .to_string(),
            to_stderr: false,
            code: 0,
        }))
    };
    let usage = |template: &str, command: &str, arg: &str| {
        Some(Outcome::Print(Print {
            text: fill(template, spec.program, command, arg, spec.help),
            to_stderr: true,
            code: spec.usage_exit,
        }))
    };
    let m = &spec.messages;

    // bun drops a "--" that comes right after the program (`hello -- x` gives
    // the program ["x"]); node keeps it. The TypeScript ran under bun.
    let mut words: &[String] = match argv.first() {
        Some(first) if first == "--" => &argv[1..],
        _ => argv,
    };

    let command = if spec.dispatch {
        let Some(first) = words.first() else {
            return help(None);
        };
        match first.as_str() {
            "-h" | "--help" => return help(None),
            "help" => {
                return help(
                    words
                        .get(1)
                        .and_then(|word| spec.commands.iter().find(|c| c.name == word)),
                )
            }
            _ => {}
        }
        let target = spec
            .aliases
            .iter()
            .find(|(alias, _)| alias == first)
            .map_or(first.as_str(), |(_, to)| to);
        let Some(command) = spec.commands.iter().find(|c| c.name == target) else {
            return usage(m.unknown_command, "", first);
        };
        words = &words[1..];
        command
    } else {
        &spec.commands[0]
    };

    // A whole word of `legacy` (-fk) is read as the spelling it stands for, up to "--".
    let end = words
        .iter()
        .position(|word| word == "--")
        .unwrap_or(words.len());
    let words: Vec<&str> = words
        .iter()
        .enumerate()
        .map(
            |(i, word)| match spec.legacy.iter().find(|(old, _)| old == word) {
                Some((_, new)) if i < end => *new,
                _ => word.as_str(),
            },
        )
        .collect();

    let mut clap = Command::new(spec.program)
        .no_binary_name(true)
        .disable_help_flag(true)
        .disable_version_flag(true)
        .args_override_self(true)
        .arg(
            ClapArg::new(HELP)
                .short('h')
                .long("help")
                .action(ArgAction::SetTrue),
        )
        .arg(ClapArg::new(ARGS).action(ArgAction::Append).num_args(0..));
    let options = || spec.options.iter().chain(command.options);
    for option in options() {
        let mut arg = ClapArg::new(option.long).long(option.long);
        if let Some(short) = option.short {
            arg = arg.short(short);
        }
        arg = if option.value {
            arg.action(ArgAction::Set)
                .num_args(1)
                .allow_hyphen_values(true)
        } else {
            arg.action(ArgAction::SetTrue)
        };
        clap = clap.arg(arg);
    }

    let matches = match clap.try_get_matches_from(words.iter().copied()) {
        Ok(matches) => matches,
        Err(error) => {
            // The option as clap names it: the word as typed for an unknown
            // one (--bogus of --bogus=1, -x of -vx), `--name <name>` for one
            // without its value.
            let named = match error.get(ContextKind::InvalidArg) {
                Some(ContextValue::String(text)) => {
                    text.split(' ').next().unwrap_or_default().to_string()
                }
                _ => return None,
            };
            return match error.kind() {
                ErrorKind::UnknownArgument => usage(m.unknown_option, command.name, &named),
                // Values are any text, so the only bad value is none at all.
                ErrorKind::InvalidValue => usage(m.missing_value, command.name, &named),
                // --verbose=1
                ErrorKind::TooManyValues => usage(m.flag_value, command.name, &named),
                _ => None,
            };
        }
    };
    if matches.get_flag(HELP) {
        return help(Some(command));
    }

    let args: Vec<String> = matches
        .get_many::<String>(ARGS)
        .map(|words| words.cloned().collect())
        .unwrap_or_default();
    let required = command.args.iter().filter(|a| a.required).count();
    if args.len() < required {
        return usage(
            m.missing_argument,
            command.name,
            command.args[args.len()].name,
        );
    }
    if !command.args.iter().any(|a| a.many) && args.len() > command.args.len() {
        return usage(m.extra_argument, command.name, &args[command.args.len()]);
    }

    let mut values = Vec::new();
    for option in options() {
        if option.value {
            if let Some(text) = matches.get_one::<String>(option.long) {
                values.push((option.long, Value::Text(text.clone())));
            }
        } else if matches.get_flag(option.long) {
            values.push((option.long, Value::Flag));
        }
    }
    Some(Outcome::Run(Parsed {
        command: command.name,
        values,
        args,
    }))
}
