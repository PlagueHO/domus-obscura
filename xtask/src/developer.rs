use std::env;
use std::error::Error;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::process::Stdio;

type TaskResult = Result<(), Box<dyn Error>>;

fn aspire_cli() -> std::ffi::OsString {
    env::var_os("DOMUS_ASPIRE_CLI").unwrap_or_else(|| "aspire".into())
}

fn binary() -> Result<PathBuf, Box<dyn Error>> {
    let path = env::current_dir()?
        .join("target")
        .join("debug")
        .join(if cfg!(windows) { "domus.exe" } else { "domus" });
    if !path.is_file() {
        return Err("Build the real application with the build task first.".into());
    }
    Ok(path)
}

fn aspire_native() -> Result<PathBuf, Box<dyn Error>> {
    prepare_aspire_native(binary, |missing| {
        if missing {
            super::run(&["build".into()])?;
        }
        super::cargo(&[
            "build",
            "--locked",
            "--package",
            "domus",
            "--features",
            "development-aspire",
        ])
    })
}

fn prepare_aspire_native(
    binary: impl Fn() -> Result<PathBuf, Box<dyn Error>>,
    build: impl FnOnce(bool) -> TaskResult,
) -> Result<PathBuf, Box<dyn Error>> {
    build(binary().is_err())?;
    binary()
}

fn root() -> Result<PathBuf, Box<dyn Error>> {
    let root = env::var_os("DOMUS_DEV_ROOT")
        .map(PathBuf::from)
        .ok_or("Set DOMUS_DEV_ROOT to an explicit absolute developer parent directory.")?;
    if !root.is_absolute() {
        return Err("DOMUS_DEV_ROOT must be absolute.".into());
    }
    Ok(root)
}

fn configuration(args: &[String]) -> Result<PathBuf, Box<dyn Error>> {
    if args.len() > 1 {
        return Err("Pass at most one absolute configuration path.".into());
    }
    let path = match args.first() {
        Some(path) => PathBuf::from(path),
        None => match env::var_os("DOMUS_DEV_CONFIG") {
            Some(path) => PathBuf::from(path),
            None => root()?.join("application").join("config.json"),
        },
    };
    if !path.is_absolute() {
        return Err("The developer configuration path must be absolute.".into());
    }
    Ok(path)
}

fn private_check_binary(native: &Path, root: &Path) -> Result<PathBuf, Box<dyn Error>> {
    let directory = root.join("bin");
    std::fs::create_dir(&directory)?;
    super::private_fixture::directory(&directory)?;
    let executable = directory.join(native.file_name().ok_or("native executable name missing")?);
    let mut executable_size = 0;
    copy_private_file(
        native,
        &executable,
        512 * 1024 * 1024,
        512 * 1024 * 1024,
        &mut executable_size,
    )?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&executable, std::fs::Permissions::from_mode(0o700))?;
    }

    let source = Path::new("frontend").join("dist-app");
    if !std::fs::symlink_metadata(&source)?.file_type().is_dir() {
        return Err("built browser assets must be a regular directory".into());
    }
    let browser = directory.join("browser");
    std::fs::create_dir(&browser)?;
    super::private_fixture::directory(&browser)?;
    let assets = source.join("assets");
    if !std::fs::symlink_metadata(&assets)?.file_type().is_dir() {
        return Err("built browser assets must contain a regular assets directory".into());
    }
    let target_assets = browser.join("assets");
    std::fs::create_dir(&target_assets)?;
    super::private_fixture::directory(&target_assets)?;

    let mut total = 0;
    copy_private_file(
        &source.join("index.html"),
        &browser.join("index.html"),
        65_536,
        16 * 1024 * 1024,
        &mut total,
    )?;
    for (count, entry) in std::fs::read_dir(assets)?.enumerate() {
        let entry = entry?;
        if !entry.file_type()?.is_file() || count >= 127 {
            return Err("browser assets must contain at most 127 regular files".into());
        }
        copy_private_file(
            &entry.path(),
            &target_assets.join(entry.file_name()),
            8 * 1024 * 1024,
            16 * 1024 * 1024,
            &mut total,
        )?;
    }
    Ok(executable)
}

fn copy_private_file(
    source: &Path,
    target: &Path,
    maximum: u64,
    total_maximum: u64,
    total: &mut u64,
) -> Result<(), Box<dyn Error>> {
    let metadata = std::fs::symlink_metadata(source)?;
    let remaining = total_maximum
        .checked_sub(*total)
        .ok_or("generated files exceed their total size limit")?;
    let limit = maximum.min(remaining);
    if !metadata.file_type().is_file() || metadata.len() > limit {
        return Err("generated file is not regular or exceeds its size limit".into());
    }
    let mut input = std::fs::File::open(source)?;
    let mut output = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(target)?;
    let copied = std::io::copy(&mut Read::by_ref(&mut input).take(limit + 1), &mut output)?;
    if copied > limit {
        return Err("generated file exceeds its size limit".into());
    }
    *total = (*total)
        .checked_add(copied)
        .ok_or("generated browser assets size overflow")?;
    Ok(())
}

fn execute(command: &mut Command) -> TaskResult {
    let status = command.status()?;
    if !status.success() {
        return Err(format!("Developer command failed: {status}").into());
    }
    Ok(())
}

pub fn package(operation: &str, args: &[String]) -> TaskResult {
    let mut command = Command::new("uv");
    command.args([
        "run",
        "--no-project",
        "--no-python-downloads",
        "--python",
        "3.14",
        "packaging/docker/check.py",
        operation,
    ]);
    if !args
        .iter()
        .any(|arg| arg == "--image" || arg.starts_with("--image="))
        && let Some(image) = env::var_os("DOMUS_IMAGE")
    {
        command.arg("--image").arg(image);
    }
    execute(command.args(args))
}

pub fn run(args: &[String]) -> TaskResult {
    match args[0].as_str() {
        "dev-aspire-doctor" => {
            if args.len() != 1 {
                return Err("dev-aspire-doctor takes no arguments.".into());
            }
            super::toolchains()?;
            let directory = Path::new("dev").join("AppHost");
            let pin: serde_json::Value =
                serde_json::from_slice(&std::fs::read(directory.join("global.json"))?)?;
            let expected = pin["sdk"]["version"]
                .as_str()
                .ok_or("Missing AppHost SDK pin.")?;
            let output = Command::new("dotnet")
                .arg("--version")
                .current_dir(directory)
                .output()
                .map_err(|error| {
                    std::io::Error::new(
                        error.kind(),
                        format!("could not run dotnet --version: {error}"),
                    )
                })?;
            if !output.status.success() || String::from_utf8(output.stdout)?.trim() != expected {
                return Err("The exact AppHost .NET SDK pin must already be installed.".into());
            }
            let output = Command::new(aspire_cli())
                .arg("--version")
                .output()
                .map_err(|error| {
                    std::io::Error::new(
                        error.kind(),
                        format!("could not run aspire --version: {error}"),
                    )
                })?;
            let actual = String::from_utf8(output.stdout)?;
            if !output.status.success() || actual.trim().split('+').next() != Some("17.0.2") {
                return Err("Aspire CLI 17.0.2 must already be installed.".into());
            }
            println!("AppHost prerequisites are available. No software was installed.");
            Ok(())
        }
        "dev-aspire" | "dev-aspire-check" => {
            run(&["dev-aspire-doctor".into()])?;
            let native = aspire_native()?;
            let fixture = if args[0] == "dev-aspire-check" {
                if args.len() != 1 {
                    return Err(
                        "dev-aspire-check takes no arguments and uses generated state.".into(),
                    );
                }
                super::cargo(&[
                    "clippy",
                    "--locked",
                    "--workspace",
                    "--all-targets",
                    "--features",
                    "development-aspire",
                    "--",
                    "-D",
                    "warnings",
                ])?;
                Some(super::private_fixture::tempdir()?)
            } else {
                None
            };
            let configuration = match &fixture {
                Some(fixture) => {
                    let application = fixture.path().join("application");
                    let check_binary = private_check_binary(&native, fixture.path())?;
                    execute(
                        Command::new(check_binary)
                            .args(["developer-init", "--confirm-fresh"])
                            .arg(&application),
                    )?;
                    let configuration = application.join("config.json");
                    let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
                    let port = listener.local_addr()?.port();
                    let mut document: serde_json::Value =
                        serde_json::from_slice(&std::fs::read(&configuration)?)?;
                    document["listen"] = format!("127.0.0.1:{port}").into();
                    document["origin"] = format!("http://127.0.0.1:{port}").into();
                    std::fs::write(&configuration, serde_json::to_vec_pretty(&document)?)?;
                    configuration
                }
                None => configuration(&args[1..])?,
            };
            let directory = Path::new("dev").join("AppHost");
            let control_directory = super::private_fixture::tempdir()?;
            let control = control_directory.path().join(if cfg!(windows) {
                "domus-control.exe"
            } else {
                "domus-control"
            });
            std::fs::copy(native, &control)?;
            let mut command = Command::new(aspire_cli());
            command
                .args(["run", "--apphost", "AppHost.csproj"])
                .current_dir(directory)
                .env("DOMUS_ASPIRE_CONTROL", control)
                .env("DOMUS_DEV_CONFIG", configuration);
            if fixture.is_some() {
                command.args(["--non-interactive", "--", "--compatibility-check"]);
            }
            super::native_jpeg::configure(&mut command)?;
            let result = execute(&mut command);
            if let Some(fixture) = fixture {
                if result.is_err() {
                    eprintln!(
                        "Rust hosting check failed; generated state retained at {}",
                        fixture.keep().display()
                    );
                } else {
                    fixture.close()?;
                }
            }
            result
        }
        "dev-doctor" => {
            if args.len() != 1 {
                return Err("dev-doctor takes no arguments.".into());
            }
            super::toolchains()?;
            execute(Command::new("cmake").arg("--version"))?;
            println!("Pinned build tools are available. No software was installed.");
            Ok(())
        }
        "dev-build" => super::run(&["build".into()]),
        "dev-setup" => {
            if args.get(1).map(String::as_str) != Some("--confirm-fresh") || args.len() != 2 {
                return Err(
                    "Use dev-setup --confirm-fresh after reviewing the selected new targets."
                        .into(),
                );
            }
            let root = root()?;
            if cfg!(windows) {
                execute(
                    Command::new("pwsh")
                        .args(["-NoProfile", "-File"])
                        .arg(Path::new("scripts").join("local-setup.ps1"))
                        .arg("-Directory")
                        .arg(root)
                        .args(["-UseExistingParent", "-SingleUserHttp", "-Port", "8080"]),
                )
            } else {
                execute(
                    Command::new(binary()?)
                        .args(["developer-init", "--confirm-fresh"])
                        .arg(root.join("application")),
                )
            }
        }
        "dev-inspect" | "dev-run" | "dev-stop" | "dev-restart" | "dev-status" | "dev-logs" => {
            let configuration = configuration(&args[1..])?;
            let binary = binary()?;
            match args[0].as_str() {
                "dev-inspect" => execute(
                    Command::new(binary)
                        .arg("developer-inspect")
                        .arg(configuration),
                ),
                "dev-run" => execute(Command::new(binary).arg("developer-run").arg(configuration)),
                "dev-restart" => {
                    execute(
                        Command::new(&binary)
                            .arg("developer-control")
                            .arg(&configuration)
                            .arg("stop"),
                    )?;
                    execute(Command::new(binary).arg("developer-run").arg(configuration))
                }
                operation => execute(
                    Command::new(binary)
                        .arg("developer-control")
                        .arg(configuration)
                        .arg(
                            operation
                                .strip_prefix("dev-")
                                .ok_or("Invalid developer operation.")?,
                        ),
                ),
            }
        }
        operation if operation.starts_with("dev-docker-") => docker(operation, &args[1..]),
        _ => Err("Unknown developer task.".into()),
    }
}

fn compose() -> Result<Command, Box<dyn Error>> {
    let project = env::var("DOMUS_DEV_DOCKER_PROJECT").map_err(
        |_| "Set DOMUS_DEV_DOCKER_PROJECT to the explicit persistent developer deployment name.",
    )?;
    if project.is_empty()
        || project.len() > 48
        || !project
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
        || project.starts_with('-')
    {
        return Err(
            "The Docker project name must use lowercase letters, digits and internal hyphens."
                .into(),
        );
    }
    let mut command = Command::new("docker");
    command.args(["compose", "--project-name", &project, "-f", "compose.yaml"]);
    if let Some(override_file) = env::var_os("DOMUS_DEV_COMPOSE_OVERRIDE") {
        let path = PathBuf::from(override_file);
        if !path.is_absolute() || !path.is_file() {
            return Err("DOMUS_DEV_COMPOSE_OVERRIDE must select an existing absolute reviewed override file.".into());
        }
        command.arg("-f").arg(path);
    }
    command.args(["--profile", "worker"]);
    Ok(command)
}

fn docker(operation: &str, args: &[String]) -> TaskResult {
    if operation == "dev-docker-doctor" {
        if !args.is_empty() {
            return Err("Docker doctor takes no arguments.".into());
        }
        let output = Command::new("docker")
            .args(["version", "--format", "{{json .Server}}"])
            .output()?;
        if !output.status.success() {
            return Err("Docker Engine is unavailable; no settings were changed.".into());
        }
        let server: serde_json::Value = serde_json::from_slice(&output.stdout)?;
        if server["Os"] != "linux" || server["Arch"] != "amd64" {
            return Err("Developer Docker requires a linux/amd64 engine.".into());
        }
        execute(Command::new("docker").args(["compose", "version"]))?;
        println!(
            "Linux engine and Compose are available. Host networking, ext-family volume storage and host browser access still require verification."
        );
        return Ok(());
    }
    let mut command = compose()?;
    match operation {
        "dev-docker-setup" if args == ["--confirm-fresh"] => {
            require_stopped("worker")?;
            require_stopped("api")?;
            execute(command.args([
                "run",
                "--rm",
                "--no-deps",
                "--pull",
                "never",
                "api",
                "developer-init",
                "--confirm-fresh",
                "/storage/application",
            ]))
        }
        "dev-docker-setup" => {
            Err("Use dev-docker-setup --confirm-fresh for a new selected volume.".into())
        }
        _ if !args.is_empty() => {
            Err("This Docker task takes no arguments; use the local deployment selectors.".into())
        }
        "dev-docker-stop" => {
            let worker = graceful_stop("worker")?;
            let api = graceful_stop("api")?;
            if !worker || !api {
                return Err("A selected container exited unsuccessfully; inspect durable receipts before restarting.".into());
            }
            Ok(())
        }
        "dev-docker-restart" => {
            docker("dev-docker-stop", &[])?;
            docker("dev-docker-run", &[])
        }
        "dev-docker-run" => {
            require_stopped("worker")?;
            require_stopped("api")?;
            execute(command.args([
                "run",
                "--rm",
                "--no-deps",
                "--pull",
                "never",
                "api",
                "configuration-check",
                "/storage/application/config.json",
            ]))?;
            let probe = docker_probe()?;
            let origin = probe["origin"].as_str().ok_or("Probe origin missing.")?;
            let mut start = compose()?;
            start.env("DOMUS_HEALTH_URL", origin).args([
                "up",
                "--detach",
                "--pull",
                "never",
                "--no-build",
                "--wait",
                "--wait-timeout",
                "60",
                "api",
            ]);
            if probe["worker"] == true {
                start.arg("worker");
            }
            if let Err(error) = execute(&mut start).and_then(|()| verify_docker_probe(&probe)) {
                eprintln!("Docker startup failed: {error}");
                docker("dev-docker-stop", &[])?;
                return Err(error);
            }
            println!("Domus ready: {origin}");
            Ok(())
        }
        "dev-docker-status" => {
            execute(command.args(["ps", "--all"]))?;
            verify_docker_probe(&docker_probe()?)
        }
        "dev-docker-logs" => execute(command.args(["logs", "--tail", "100", "api", "worker"])),
        _ => Err("Unknown Docker developer task.".into()),
    }
}

fn require_stopped(service: &str) -> TaskResult {
    let output = compose()?
        .args(["ps", "--all", "--format", "json", service])
        .output()?;
    if !output.status.success() {
        return Err("Could not inspect Docker process state.".into());
    }
    check_stopped_containers(&output.stdout)
}

fn check_stopped_containers(bytes: &[u8]) -> TaskResult {
    for value in serde_json::Deserializer::from_slice(bytes).into_iter::<serde_json::Value>() {
        let value = value?;
        let states = match &value {
            serde_json::Value::Array(states) => states.as_slice(),
            _ => std::slice::from_ref(&value),
        };
        for state in states {
            if state["State"] != "exited" && state["State"] != "created" {
                return Err(
                    "A selected container is not stopped. Stop it before this command.".into(),
                );
            }
            if state["ExitCode"] != 0 {
                return Err("A selected container has an unsuccessful or unknown exit; inspect durable receipts before restarting.".into());
            }
        }
    }
    Ok(())
}

fn graceful_stop(service: &str) -> Result<bool, Box<dyn Error>> {
    let mut successful = true;
    let output = compose()?
        .args(["ps", "--all", "--quiet", service])
        .output()?;
    if !output.status.success() {
        return Err("Could not inspect Docker ownership.".into());
    }
    for id in String::from_utf8(output.stdout)?.split_whitespace() {
        let inspect = Command::new("docker")
            .args(["inspect", "--format", "{{json .State}}", id])
            .output()?;
        if !inspect.status.success() {
            return Err("Could not inspect the selected container.".into());
        }
        let state: serde_json::Value = serde_json::from_slice(&inspect.stdout)?;
        if state["Paused"] == true || state["Restarting"] == true {
            return Err(
                "Paused/restarting containers need explicit operator inspection before shutdown."
                    .into(),
            );
        }
        if state["Running"] == false {
            successful &= state["ExitCode"] == 0;
            continue;
        }
        if state["Running"] != true {
            return Err("Could not confirm the selected container running state.".into());
        }
        execute(Command::new("docker").args(["kill", "--signal", "SIGTERM", id]))?;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(120);
        loop {
            let inspect = Command::new("docker")
                .args(["inspect", "--format", "{{json .State}}", id])
                .output()?;
            if !inspect.status.success() {
                return Err("Container exit could not be confirmed.".into());
            }
            let state: serde_json::Value = serde_json::from_slice(&inspect.stdout)?;
            if state["Running"] == false {
                successful &= state["ExitCode"] == 0;
                break;
            }
            if std::time::Instant::now() >= deadline {
                return Err(format!(
                    "{service} is still draining. No force kill was sent; do not restart."
                )
                .into());
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    }
    Ok(successful)
}

fn docker_probe() -> Result<serde_json::Value, Box<dyn Error>> {
    let output = compose()?
        .args([
            "run",
            "--rm",
            "--no-deps",
            "--pull",
            "never",
            "api",
            "developer-probe-info",
            "/storage/application/config.json",
        ])
        .output()?;
    if !output.status.success() {
        return Err(format!(
            "Docker probe configuration failed: {}",
            String::from_utf8_lossy(&output.stderr)
        )
        .into());
    }
    Ok(serde_json::from_slice(&output.stdout)?)
}

fn verify_docker_probe(probe: &serde_json::Value) -> TaskResult {
    let mut child = Command::new(binary()?)
        .arg("developer-probe-remote")
        .stdin(Stdio::piped())
        .spawn()?;
    child
        .stdin
        .take()
        .ok_or("Probe stdin missing.")?
        .write_all(&serde_json::to_vec(probe)?)?;
    let status = child.wait()?;
    if !status.success() {
        return Err("Host browser/API/worker readiness failed; inspect Docker logs and supported host networking.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn developer_aspire_refreshes_existing_helpers_before_copying() -> TaskResult {
        use std::cell::Cell;
        for missing in [false, true] {
            let refreshed = Cell::new(false);
            let binary = || {
                if missing && !refreshed.get() {
                    Err("missing binary".into())
                } else if refreshed.get() {
                    Ok(PathBuf::from("current"))
                } else {
                    Ok(PathBuf::from("old"))
                }
            };
            let result = prepare_aspire_native(binary, |was_missing| {
                assert_eq!(was_missing, missing);
                refreshed.set(true);
                Ok(())
            })?;
            assert_eq!(result, PathBuf::from("current"));
        }
        assert!(
            prepare_aspire_native(|| Ok(PathBuf::from("old")), |_| Err("build failed".into()))
                .is_err()
        );
        Ok(())
    }

    #[test]
    fn developer_docker_requires_confirmed_successful_stopped_containers() {
        for bytes in [
            b"".as_slice(),
            b"[]",
            br#"{"State":"exited","ExitCode":0}"#,
            br#"[{"State":"created","ExitCode":0},{"State":"exited","ExitCode":0}]"#,
            b"{\"State\":\"exited\",\"ExitCode\":0}\n{\"State\":\"created\",\"ExitCode\":0}\n",
        ] {
            assert!(check_stopped_containers(bytes).is_ok());
        }
        for bytes in [
            br#"{"State":"running","ExitCode":0}"#.as_slice(),
            br#"{"State":"exited","ExitCode":1}"#,
            br#"{"State":"exited"}"#,
            br#"[{"State":"exited","ExitCode":0},{"State":"paused","ExitCode":0}]"#,
            b"invalid",
        ] {
            assert!(check_stopped_containers(bytes).is_err());
        }
    }
}
