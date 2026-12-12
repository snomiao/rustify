//! The Rust half of the example. A command line that parses prints what it
//! got, one JSON line, as hello.ts does. It reads by cli.json, or with
//! CLI_SPEC=single by single.json.

// The example prints every value itself, so Parsed::flag and ::value go unused.
#[allow(dead_code)]
#[path = "../../../../templates/cli/args.rs"]
mod args;
mod cli_spec;
mod single_spec;

fn json(text: &str) -> String {
    let mut out = String::from("\"");
    for ch in text.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn main() {
    let Some(words) = std::env::args_os()
        .skip(1)
        .map(|word| word.into_string().ok())
        .collect::<Option<Vec<String>>>()
    else {
        eprintln!("hello: an argument is not UTF-8 (a port hands this back)");
        std::process::exit(70);
    };
    // CLI_SPEC=single: the program without commands (single.json).
    let spec = if std::env::var_os("CLI_SPEC").is_some_and(|name| name == "single") {
        &single_spec::SPEC
    } else {
        &cli_spec::SPEC
    };
    match args::parse(spec, &words) {
        Some(args::Outcome::Print(print)) => std::process::exit(print.print()),
        Some(args::Outcome::Run(got)) => {
            let mut values: Vec<(&str, String)> = got
                .values
                .iter()
                .map(|(name, value)| {
                    (
                        *name,
                        match value {
                            args::Value::Flag => "true".to_string(),
                            args::Value::Text(text) => json(text),
                        },
                    )
                })
                .collect();
            values.sort();
            let values: Vec<String> = values
                .iter()
                .map(|(name, value)| format!("{}:{value}", json(name)))
                .collect();
            let words: Vec<String> = got.args.iter().map(|word| json(word)).collect();
            println!(
                "{{\"command\":{},\"values\":{{{}}},\"args\":[{}]}}",
                json(got.command),
                values.join(","),
                words.join(",")
            );
        }
        None => {
            eprintln!("hello: args.rs could not answer this (a port hands it back)");
            std::process::exit(70);
        }
    }
}
