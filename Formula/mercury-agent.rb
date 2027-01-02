# Homebrew formula for Mercury Agent.
#   brew tap ms1963/mercury https://github.com/ms1963/Mercury-Agent-featuring-Jev
#   brew install ms1963/mercury/mercury-agent
# url and sha256 are written for each release by: node scripts/package-manifests.mjs <version>
class MercuryAgent < Formula
  desc "Self-hosted AI agent with tool approvals, policies, budgets and run replay"
  homepage "https://github.com/ms1963/Mercury-Agent-featuring-Jev"
  url "https://registry.npmjs.org/mercury-agent-jev/-/mercury-agent-jev-6.10.0.tgz"
  sha256 "dfd7a5c77cd7176a349fb1e30577d8ebef99ba09ec9d3bf2e0bd1abde0887194"
  license "MIT"

  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink libexec.glob("bin/*")
    # The command opens its data directory when it starts, so give the build one of its own.
    ENV["MERCURY_HOME"] = buildpath/"home"
    generate_completions_from_executable(bin/"mercury", "completion")
  end

  service do
    run [opt_bin/"mercury", "serve"]
    keep_alive true
    working_dir Dir.home
    environment_variables PATH: std_service_path_env
    log_path var/"log/mercury-agent.log"
    error_log_path var/"log/mercury-agent.log"
  end

  def caveats
    <<~EOS
      Create your administrator and choose a model:
        mercury setup
      Settings, keys and memory are kept in ~/.mercury, also after brew uninstall.
    EOS
  end

  test do
    ENV["MERCURY_HOME"] = (testpath/"home").to_s
    assert_equal "mercury #{version}", shell_output("#{bin}/mercury --version").strip
    # Every answer as an option: with a terminal, mercury setup asks for the ones that are missing.
    system bin/"mercury", "setup", "--username", "brew", "--password", "brew-test-123",
           "--provider", "ollama", "--model", "ollama/llama3.1", "--execution", "isolated"
    assert_match "installed with: Homebrew", shell_output("#{bin}/mercury doctor")

    port = free_port
    pid = spawn bin/"mercury", "serve", "--port", port.to_s
    begin
      output = shell_output("curl --silent --retry 30 --retry-connrefused --retry-delay 1 http://127.0.0.1:#{port}/health")
      assert_match "\"version\":\"#{version}\"", output
    ensure
      Process.kill "TERM", pid
      Process.wait pid
    end
  end
end
