//! Prints the help each command prints, as one JSON object by the id the docs name it with, for
//! `scripts/docs-facts.ts --cli` to write into the docs facts file.

fn main() {
    let pages: serde_json::Map<String, serde_json::Value> = veloq_cli::args::help_pages()
        .into_iter()
        .map(|(id, help)| (id, serde_json::Value::String(help)))
        .collect();
    println!(
        "{}",
        serde_json::to_string_pretty(&pages).expect("help pages as JSON")
    );
}
