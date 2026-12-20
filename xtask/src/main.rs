use std::env;
use std::error::Error;
use std::path::Path;
use std::process::{Command, ExitCode};

mod developer;
mod linux_package;
mod native_jpeg;
mod package;
mod physical_scale;
#[path = "../../crates/domus/tests/support/private.rs"]
mod private_fixture;
use package as windows_package;

fn execute(program: &str, args: &[&str]) -> Result<(), Box<dyn Error>> {
    println!("> {program} {}", args.join(" "));
    let status = Command::new(program).args(args).status()?;
    if !status.success() {
        return Err(format!("{program} failed with {status}").into());
    }
    Ok(())
}

fn cargo(args: &[&str]) -> Result<(), Box<dyn Error>> {
    let program = env::var("CARGO")?;
    let mut command = Command::new(&program);
    command.args(args);
    if args.first() != Some(&"fmt") {
        native_jpeg::configure(&mut command)?;
    }
    println!("> {program} {}", args.join(" "));
    let status = command.status()?;
    if !status.success() {
        return Err(format!("{program} failed with {status}").into());
    }
    Ok(())
}

fn pnpm(args: &[&str]) -> Result<(), Box<dyn Error>> {
    execute(if cfg!(windows) { "pnpm.cmd" } else { "pnpm" }, args)
}

fn contracts(check: bool) -> Result<(), Box<dyn Error>> {
    cargo(&[
        "run",
        "--locked",
        "--quiet",
        "--package",
        "domus",
        "--",
        if check {
            "contracts-check"
        } else {
            "contracts"
        },
        "frontend/src/generated",
    ])
}

fn require_version(program: &str, expected: &str) -> Result<(), Box<dyn Error>> {
    let output = Command::new(program)
        .arg("--version")
        .output()
        .map_err(|error| {
            std::io::Error::new(
                error.kind(),
                format!("could not run {program} --version: {error}"),
            )
        })?;
    let actual = String::from_utf8(output.stdout)?;
    if !output.status.success()
        || !actual
            .split_whitespace()
            .any(|part| part.trim_start_matches('v') == expected)
    {
        return Err(format!("{program} must be {expected}; received {}", actual.trim()).into());
    }
    Ok(())
}

fn toolchains() -> Result<(), Box<dyn Error>> {
    require_version("rustc", env!("CARGO_PKG_RUST_VERSION"))?;
    let node = std::fs::read_to_string(".node-version")?;
    require_version("node", node.trim())?;
    let package: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string("package.json")?)?;
    let manager = package["packageManager"]
        .as_str()
        .ok_or("missing packageManager")?;
    let version = manager
        .strip_prefix("pnpm@")
        .ok_or("packageManager must pin pnpm")?;
    require_version(if cfg!(windows) { "pnpm.cmd" } else { "pnpm" }, version)
}

fn run(args: &[String]) -> Result<(), Box<dyn Error>> {
    env::set_current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join(".."))?;
    match args.first().map(String::as_str) {
        Some(task) if task.starts_with("dev-") => developer::run(args),
        Some("bootstrap") => {
            toolchains()?;
            pnpm(&["install", "--frozen-lockfile"])
        }
        Some("contracts") => contracts(false),
        Some("dev") => {
            if args.len() != 1 {
                return Err("dev takes no arguments.".into());
            }
            let (configuration, fresh) = developer::launch_configuration(&[])?;
            toolchains()?;
            pnpm(&["--dir", "frontend", "run", "build:app"])?;
            cargo(&["build", "--locked", "--package", "domus"])?;
            if fresh {
                developer::run(&["dev-setup".into(), "--confirm-fresh".into()])?;
            }
            let path = configuration.to_str().ok_or("Configuration path is not UTF-8.")?;
            developer::run(&["dev-run".into(), path.into()])
        }
        Some("package-windows") | Some("installer-windows") => {
            toolchains()?;
            contracts(true)?;
            pnpm(&["--dir", "frontend", "run", "build:app"])?;
            windows_package::build(args[0] == "installer-windows")
        }
        Some("package-check") => {
            let root = Path::new("target/windows-package");
            windows_package::verify(root)?;
            windows_package::smoke(root)
        }
        Some("package-linux") | Some("package-linux-container") => {
            let revision = if args[0] == "package-linux-container" {
                if args.len() != 2 {
                    return Err("package-linux-container requires the source commit".into());
                }
                Some(args[1].as_str())
            } else {
                None
            };
            linux_package::require_host()?;
            toolchains()?;
            contracts(true)?;
            pnpm(&["--dir", "frontend", "run", "build:app"])?;
            linux_package::build(revision)
        }
        Some("docker-build") | Some("docker-check") => {
            developer::package(
                if args[0] == "docker-build" { "build" } else { "check" },
                &args[1..],
            )
        }
        Some("package-check-linux") => {
            linux_package::require_host()?;
            linux_package::check()
        }
        Some("local-test") => {
            toolchains()?;
            pnpm(&["--dir", "frontend", "run", "build:local-test"])?;
            cargo(&["run", "--locked", "--package", "domus", "--example", "local_test"])
        }
        Some("local-test-build") => {
            toolchains()?;
            pnpm(&["--dir", "frontend", "run", "build:local-test"])?;
            cargo(&["build", "--locked", "--package", "domus", "--example", "local_test"])
        }
        Some("browser-build") => {
            toolchains()?;
            pnpm(&["--dir", "frontend", "run", "build:app"])?;
            cargo(&["build", "--locked", "--package", "domus", "--example", "browser_workflow"])?;
            Ok(())
        }
        Some("browser") => {
            toolchains()?;
            let assets = private_fixture::tempdir()?;
            let result = (|| {
                let path = assets.path().to_str().ok_or("browser fixture path is not UTF-8")?;
                pnpm(&["--dir", "frontend", "run", "build:app", "--outDir", path])?;
                cargo(&["build", "--locked", "--package", "domus", "--example", "browser_workflow"])?;
                let program = if cfg!(windows) { "pnpm.cmd" } else { "pnpm" };
                println!("> {program} --dir frontend run test:browser");
                let status = Command::new(program)
                    .args(["--dir", "frontend", "run", "test:browser"])
                    .args(args.iter().skip(1))
                    .env("DOMUS_BROWSER_WORKFLOW_ASSETS", assets.path())
                    .status()?;
                if !status.success() {
                    return Err(format!("{program} failed with {status}").into());
                }
                Ok::<_, Box<dyn Error>>(())
            })();
            assets.close()?;
            result?;
            Ok(())
        }
        Some("fmt") => {
            cargo(&["fmt", "--all"])?;
            pnpm(&["format"])
        }
        Some("check") => {
            toolchains()?;
            contracts(true)?;
            cargo(&["fmt", "--all", "--check"])?;
            cargo(&[
                "clippy",
                "--locked",
                "--workspace",
                "--all-targets",
                "--",
                "-D",
                "warnings",
            ])?;
            cargo(&["test", "--locked", "--workspace"])?;
            cargo(&["test", "--locked", "--package", "domus", "--example", "local_test"])?;
            cargo(&["test", "--locked", "--package", "domus", "--example", "browser_workflow"])?;
            pnpm(&["format:check"])?;
            pnpm(&["--dir", "frontend", "run", "check"])?;
            Ok(())
        }
        Some("test") => {
            let mut test_args = vec!["test", "--locked", "--workspace"];
            test_args.extend(args.iter().skip(1).map(String::as_str));
            cargo(&test_args)
        }
        Some("build") => {
            toolchains()?;
            contracts(true)?;
            pnpm(&["--dir", "frontend", "run", "build"])?;
            pnpm(&["--dir", "frontend", "run", "build:app"])?;
            cargo(&["build", "--locked", "--package", "domus"])
        }
        Some("smoke") => cargo(&[
            "run",
            "--locked",
            "--quiet",
            "--package",
            "domus",
            "--",
            "version",
        ]),
        Some("scale") => cargo(&[
            "test",
            "--locked",
            "--package",
            "domus",
            "--test",
            "scale",
            "--",
            "--ignored",
        ]),
        Some("scale-physical") => physical_scale::run(false),
        Some("scale-physical-full") => physical_scale::run(true),
        _ => Err(
            "Usage: cargo task <bootstrap|contracts|dev|fmt|check|test [filter]|scale|scale-physical|scale-physical-full|build|smoke|package-windows|installer-windows|package-check|package-linux|package-linux-container <commit>|package-check-linux|docker-build|docker-check|local-test|local-test-build|browser-build|browser>"
                .into(),
        ),
    }
}

fn main() -> ExitCode {
    match run(&env::args().skip(1).collect::<Vec<_>>()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}
