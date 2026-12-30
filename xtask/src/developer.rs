use std::env;
use std::error::Error;
use std::io::{BufRead, BufReader, IsTerminal, Read, Seek, SeekFrom, Write};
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
        } else {
            super::pnpm(&["--dir", "frontend", "run", "build:app"])?;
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

pub(super) fn root() -> Result<PathBuf, Box<dyn Error>> {
    let root = selected_root(
        env::var_os("DOMUS_ROOT"),
        env::var_os("LOCALAPPDATA"),
        env::var_os("XDG_DATA_HOME"),
        env::var_os("HOME"),
        cfg!(windows),
    )
    .ok_or("Set DOMUS_ROOT to an absolute application storage directory.")?;
    if !root.is_absolute() {
        return Err("The developer root must be absolute.".into());
    }
    Ok(root)
}

fn selected_root(
    explicit: Option<std::ffi::OsString>,
    local_app_data: Option<std::ffi::OsString>,
    xdg_data_home: Option<std::ffi::OsString>,
    home: Option<std::ffi::OsString>,
    windows: bool,
) -> Option<PathBuf> {
    explicit.map(PathBuf::from).or_else(|| {
        if windows {
            local_app_data
                .filter(|path| !path.is_empty())
                .map(|path| PathBuf::from(path).join("domus-dev"))
        } else {
            xdg_data_home
                .filter(|path| !path.is_empty())
                .map(PathBuf::from)
                .or_else(|| home.map(|path| PathBuf::from(path).join(".local").join("share")))
                .map(|path| path.join("domus-dev"))
        }
    })
}

pub(super) fn launch_configuration(args: &[String]) -> Result<(PathBuf, bool), Box<dyn Error>> {
    let path = configuration(args)?;
    if path.try_exists()? {
        return Ok((path, false));
    }
    if !args.is_empty() {
        return Err(format!(
            "Developer configuration does not exist: {}.",
            path.display()
        )
        .into());
    }
    let root = root()?;
    let stdin = std::io::stdin();
    if !stdin.is_terminal() {
        return Err("Fresh developer setup requires confirmation. Run dev-build, then dev-setup --confirm-fresh after reviewing the selected root.".into());
    }
    confirm_fresh(&root, &mut stdin.lock(), &mut std::io::stdout())?;
    Ok((path, true))
}

fn confirm_fresh(root: &Path, input: &mut impl BufRead, output: &mut impl Write) -> TaskResult {
    writeln!(
        output,
        "Fresh developer setup will create application state under {}. Existing targets are never replaced.",
        root.display()
    )?;
    write!(output, "Type yes to continue: ")?;
    output.flush()?;
    let mut answer = String::new();
    input.read_line(&mut answer)?;
    if !answer.trim().eq_ignore_ascii_case("yes") {
        return Err("Fresh developer setup was not confirmed. Nothing was changed.".into());
    }
    Ok(())
}

pub(super) fn configuration(args: &[String]) -> Result<PathBuf, Box<dyn Error>> {
    configuration_from(
        args,
        if args.is_empty() {
            root()?
        } else {
            PathBuf::new()
        },
    )
}

fn configuration_from(args: &[String], root: PathBuf) -> Result<PathBuf, Box<dyn Error>> {
    if args.len() > 1 {
        return Err("Pass at most one absolute configuration path.".into());
    }
    let path = match args.first() {
        Some(path) => PathBuf::from(path),
        None => root.join("config.json"),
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
    let metadata = std::fs::symlink_metadata(native)?;
    let limit = 512 * 1024 * 1024;
    if !metadata.file_type().is_file() || metadata.len() > limit {
        return Err("native executable is not regular or exceeds 512 MiB".into());
    }
    let input = std::fs::File::open(native)?;
    let mut output = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&executable)?;
    if std::io::copy(&mut input.take(limit + 1), &mut output)? > limit {
        return Err("native executable exceeds 512 MiB".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&executable, std::fs::Permissions::from_mode(0o700))?;
    }

    let browser = directory.join("browser");
    std::fs::create_dir(&browser)?;
    super::private_fixture::directory(&browser)?;
    let browser = browser
        .to_str()
        .ok_or("browser fixture path is not UTF-8")?;
    super::pnpm(&["--dir", "frontend", "run", "build:app", "--outDir", browser])?;
    Ok(executable)
}

fn execute(command: &mut Command) -> TaskResult {
    let status = command.status()?;
    if !status.success() {
        return Err(format!("Developer command failed: {status}").into());
    }
    Ok(())
}

fn execute_aspire_check(command: &mut Command) -> TaskResult {
    let mut child = command
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let stdout = child.stdout.take().ok_or("Aspire stdout missing")?;
    let stderr = child.stderr.take().ok_or("Aspire stderr missing")?;
    let stdout = std::thread::spawn(move || forward_aspire_output(stdout, false));
    let stderr = std::thread::spawn(move || forward_aspire_output(stderr, true));
    let status = child.wait()?;
    let stdout = stdout.join().map_err(|_| "Aspire stdout reader failed")??;
    let stderr = stderr.join().map_err(|_| "Aspire stderr reader failed")??;
    if status.success() {
        return Ok(());
    }
    if let Some(log) = stderr.or(stdout) {
        match aspire_failure(&log) {
            Ok(Some(failure)) => eprintln!("Aspire AppHost failure:\n{failure}"),
            Ok(None) => eprintln!("Aspire log contained no AppHost exception."),
            Err(error) => eprintln!("Could not read Aspire failure: {error}"),
        }
    } else {
        eprintln!("Aspire did not report a diagnostic log path.");
    }
    Err(format!("Developer command failed: {status}").into())
}

fn forward_aspire_output(reader: impl Read, stderr: bool) -> std::io::Result<Option<PathBuf>> {
    let mut reader = BufReader::new(reader);
    let mut line = Vec::new();
    let mut log = None;
    loop {
        line.clear();
        let count = reader.by_ref().take(65_536).read_until(b'\n', &mut line)?;
        if count == 0 {
            break;
        }
        if count == 65_536 && !line.ends_with(b"\n") {
            reader.skip_until(b'\n')?;
            continue;
        }
        let line = String::from_utf8_lossy(&line);
        if let Some((_, path)) = line.split_once("See logs at ") {
            let path = path.trim();
            if !path.is_empty() {
                log = Some(PathBuf::from(path));
            }
        }
        let line = redact_aspire_login(&line);
        if stderr {
            std::io::stderr().write_all(line.as_bytes())?;
        } else {
            std::io::stdout().write_all(line.as_bytes())?;
        }
    }
    Ok(log)
}

fn redact_aspire_login(line: &str) -> String {
    let mut result = line.to_owned();
    for prefix in ["login?t=", "login?T="] {
        let mut search_from = 0;
        while let Some(relative) = result[search_from..].find(prefix) {
            let start = search_from + relative;
            let value = start + prefix.len();
            let end = value
                + result[value..]
                    .find(|character: char| {
                        !character.is_ascii_alphanumeric() && character != '_' && character != '-'
                    })
                    .unwrap_or(result.len() - value);
            if end == value {
                search_from = value;
                continue;
            }
            result.replace_range(value..end, "[redacted]");
            search_from = value + "[redacted]".len();
        }
    }
    result
}

fn aspire_failure(path: &Path) -> Result<Option<String>, Box<dyn Error>> {
    let mut file = std::fs::File::open(path)?;
    let size = file.metadata()?.len();
    file.seek(SeekFrom::Start(size.saturating_sub(4 * 1024 * 1024)))?;
    let mut bytes = Vec::new();
    file.take(4 * 1024 * 1024).read_to_end(&mut bytes)?;
    Ok(extract_aspire_failure(&String::from_utf8_lossy(&bytes)))
}

fn extract_aspire_failure(log: &str) -> Option<String> {
    let mut failure: Option<String> = None;
    let mut stack = false;
    for line in log.lines() {
        if let Some((_, message)) = line.split_once("[FAIL] [AppHost] ") {
            if message.contains("Exception") || message.starts_with("fail:") {
                failure = Some(message.to_owned());
                stack = true;
            } else if stack && message.trim_start().starts_with("at ") {
                if let Some(failure) = &mut failure
                    && failure.lines().count() < 32
                {
                    failure.push('\n');
                    failure.push_str(message.trim_end());
                }
            } else {
                stack = false;
            }
        } else if stack
            && (line.trim_start().starts_with("at ")
                || line.trim_start().starts_with("--->")
                || line.trim_start().starts_with("--- End of inner exception"))
        {
            if let Some(failure) = &mut failure
                && failure.lines().count() < 32
            {
                failure.push('\n');
                failure.push_str(line);
            }
        } else if stack && line.starts_with("   ") && line.contains("Exception") {
            if let Some(failure) = &mut failure {
                failure.push('\n');
                failure.push_str(line);
            }
        } else if line.contains("] [") {
            stack = false;
        }
    }
    failure.map(|text| redact_aspire_login(&text))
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
        "dev-aspire-prepare" => {
            if args.len() != 1 {
                return Err("dev-aspire-prepare takes no arguments.".into());
            }
            let selected = match env::var_os("DOMUS_DEV_CONFIG") {
                Some(path) => vec![
                    path.into_string()
                        .map_err(|_| "The developer configuration path must be UTF-8.")?,
                ],
                None => Vec::new(),
            };
            let configuration = configuration(&selected)?;
            if !configuration.try_exists()? {
                return Err(format!(
                    "Developer configuration does not exist: {}. Run dev-aspire to set up a fresh root.",
                    configuration.display()
                )
                .into());
            }
            run(&["dev-aspire-doctor".into()])?;
            let native = aspire_native()?;
            let control_directory = super::private_fixture::tempdir()?;
            let control = control_directory.path().join(if cfg!(windows) {
                "domus-control.exe"
            } else {
                "domus-control"
            });
            std::fs::copy(native, &control)?;
            let mut command = Command::new("cargo");
            super::native_jpeg::configure(&mut command)?;
            let mut environment = std::collections::BTreeMap::new();
            for name in ["PATH", "INCLUDE", "LIB", "LIBPATH"] {
                if let Some(value) = env::var_os(name) {
                    environment.insert(
                        name.to_owned(),
                        value.into_string().map_err(|_| {
                            format!("The {name} build environment variable must be UTF-8.")
                        })?,
                    );
                }
            }
            for (name, value) in command.get_envs() {
                if let Some(value) = value {
                    environment.insert(
                        name.to_string_lossy().into_owned(),
                        value
                            .to_str()
                            .ok_or("The native JPEG build environment must be UTF-8.")?
                            .to_owned(),
                    );
                }
            }
            println!(
                "DOMUS_ASPIRE_PREPARED={}",
                serde_json::json!({
                    "configuration": configuration,
                    "control": control,
                    "environment": environment,
                })
            );
            std::io::stdout().flush()?;
            let mut line = String::new();
            std::io::stdin().read_line(&mut line)?;
            control_directory.close()?;
            Ok(())
        }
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
            let selected = if args[0] == "dev-aspire" {
                Some(launch_configuration(&args[1..])?)
            } else {
                None
            };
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
                    document["services"]["discovery"] = serde_json::json!([]);
                    document["services"]["metadata"] = serde_json::json!([]);
                    document["listen"] = format!("127.0.0.1:{port}").into();
                    document["origin"] = format!("http://127.0.0.1:{port}").into();
                    std::fs::write(&configuration, serde_json::to_vec_pretty(&document)?)?;
                    configuration
                }
                None => {
                    let (configuration, fresh) =
                        selected.ok_or("Developer configuration selection is missing.")?;
                    if fresh {
                        run(&["dev-setup".into(), "--confirm-fresh".into()])?;
                    }
                    configuration
                }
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
                .env("DOMUS_DEV_CONFIG", configuration);
            if let Some(fixture) = &fixture {
                command
                    .env_remove("DOMUS_ASPIRE_CONTROL")
                    .env_remove("DOMUS_DEV_CONFIG")
                    .env("DOMUS_ROOT", fixture.path().join("application"));
                command.args(["--non-interactive", "--", "--compatibility-check"]);
            } else {
                command.env("DOMUS_ASPIRE_CONTROL", control);
            }
            super::native_jpeg::configure(&mut command)?;
            let result = if fixture.is_some() {
                execute_aspire_check(&mut command)
            } else {
                execute(&mut command)
            };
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
            configuration(&[])?;
            let root = root()?;
            execute(
                Command::new(binary()?)
                    .args(["developer-init", "--confirm-fresh"])
                    .arg(root),
            )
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
    let project = match env::var("DOMUS_DEV_DOCKER_PROJECT") {
        Ok(project) => project,
        Err(env::VarError::NotPresent) => "domus-obscura-dev".into(),
        Err(error) => return Err(error.into()),
    };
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
    fn developer_root_defaults_only_when_no_root_is_selected() {
        let parent = std::env::temp_dir();
        let explicit = parent.join("selected");
        assert_eq!(
            selected_root(
                None,
                Some(parent.clone().into_os_string()),
                None,
                None,
                true
            ),
            Some(parent.join("domus-dev"))
        );
        assert_eq!(
            selected_root(
                Some(explicit.clone().into_os_string()),
                Some(parent.clone().into_os_string()),
                None,
                None,
                true
            ),
            Some(explicit)
        );
        assert_eq!(
            selected_root(
                None,
                None,
                Some(parent.clone().into_os_string()),
                None,
                false
            ),
            Some(parent.join("domus-dev"))
        );
    }

    #[test]
    fn fresh_setup_requires_explicit_confirmation() -> TaskResult {
        let root = std::env::temp_dir().join("domus-developer-root");
        let mut output = Vec::new();
        confirm_fresh(&root, &mut b"yes\n".as_slice(), &mut output)?;
        assert!(String::from_utf8(output)?.contains("Existing targets are never replaced"));
        assert!(confirm_fresh(&root, &mut b"no\n".as_slice(), &mut Vec::new()).is_err());
        assert!(confirm_fresh(&root, &mut b"".as_slice(), &mut Vec::new()).is_err());
        Ok(())
    }

    #[test]
    fn developer_configuration_uses_root_or_explicit_path() -> TaskResult {
        let root = std::env::temp_dir().join("domus-developer-root");
        let expected = root.join("config.json");
        let other = root.join("other.json");
        assert_eq!(configuration_from(&[], root.clone())?, expected);
        assert_eq!(
            configuration_from(&[other.to_string_lossy().into_owned()], root)?,
            other
        );
        Ok(())
    }

    #[test]
    fn aspire_failure_keeps_only_apphost_exception_and_stack() {
        let log = concat!(
            "[INFO] [AppHost] Dashboard http://127.0.0.1:18888/login?t=private\n",
            "[FAIL] [AppHost] Unhandled exception. System.InvalidOperationException: bad\n",
            "   at Program.Main() in Program.cs:line 33\n",
            "[FAIL] [AppHost]    at Runner.Main()\n",
            "[FAIL] [AppHost] Other output that must not leak\n",
            "[INFO] [AppHost] http://127.0.0.1:18888/login?t=another"
        );
        assert_eq!(
            extract_aspire_failure(log).as_deref(),
            Some(concat!(
                "Unhandled exception. System.InvalidOperationException: bad\n",
                "   at Program.Main() in Program.cs:line 33\n",
                "   at Runner.Main()"
            ))
        );
        assert_eq!(extract_aspire_failure("[INFO] [AppHost] started"), None);
        assert_eq!(
            redact_aspire_login("login?t=a&x=1 login?t=b"),
            "login?t=[redacted]&x=1 login?t=[redacted]"
        );
    }

    #[test]
    fn aspire_output_finds_stderr_log_path_without_exposing_dashboard_tokens() -> TaskResult {
        let output = b"prefix See logs at C:\\Users\\runner\\.aspire\\logs\\cli.log\n";
        assert_eq!(
            forward_aspire_output(output.as_slice(), false)?,
            Some(PathBuf::from("C:\\Users\\runner\\.aspire\\logs\\cli.log"))
        );
        Ok(())
    }

    #[test]
    fn aspire_output_keeps_log_path_after_oversized_line() -> TaskResult {
        for remainder in [10, 8_192] {
            let mut output = b"See logs at ignored.log".to_vec();
            output.resize(65_536, b'x');
            output.resize(65_536 + remainder, b'x');
            output.extend_from_slice(b"\nSee logs at actual.log\n");
            assert_eq!(
                forward_aspire_output(output.as_slice(), false)?,
                Some(PathBuf::from("actual.log"))
            );
        }
        Ok(())
    }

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
