import { daemonCommand, stopCommand } from "./commands/daemon";
import { loginCommand } from "./commands/login";
import { statusCommand } from "./commands/status";
import { submitCommand } from "./commands/submit";

const command = process.argv[2];

async function main() {
  switch (command) {
    case "login":
      await loginCommand();
      break;
    case "status":
      await statusCommand();
      break;
    case "daemon":
      await daemonCommand();
      break;
    case "stop":
      stopCommand();
      break;
    default:
      await submitCommand();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
