{ pkgs, config, ... }:

{
  name = "openai-proxy";

  languages.javascript = {
    enable = true;
    package = pkgs.nodejs_22;
  };

  env = {
    PORT = "3000";
    HOST = "tailscale";
    TARGET_BASE_URL = "https://api.sakana.ai";
  };

  processes.proxy.exec = "node server.js";

  containers.proxy = {
    name = "openai-proxy";
    version = "latest";
    startupCommand = config.processes.proxy.exec;
    workingDir = "/env";
  };

  enterShell = ''
    echo "OpenAI-compatible proxy dev shell"
    node --version
  '';

  scripts.start.exec = "node server.js";
  scripts.build-image.exec = "devenv container build proxy";
  scripts.load-image.exec = "devenv container copy proxy --registry containers-storage:";
  scripts.reload-quadlet.exec = "systemctl --user daemon-reload && systemctl --user restart openai-proxy.service";

  enterTest = ''
    node --check server.js
  '';
}
