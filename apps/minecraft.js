const { validateAbsoluteLinuxPath } = require('../security/validation');

class MinecraftOperationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MinecraftOperationError';
    this.code = code;
  }
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function assertEnum(value, allowed) {
  if (!allowed.includes(value)) {
    throw new MinecraftOperationError('MINECRAFT_INPUT_INVALID', 'Invalid action input');
  }
  return value;
}

function assertPlayer(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_]{1,16}$/.test(value)) {
    throw new MinecraftOperationError('MINECRAFT_INPUT_INVALID', 'Invalid player name');
  }
  return value;
}

function assertMessage(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 120 || /[\r\n]/.test(value)) {
    throw new MinecraftOperationError('MINECRAFT_INPUT_INVALID', 'Invalid announcement');
  }
  return value;
}

function createMinecraftAdapter(config) {
  const mcPath = validateAbsoluteLinuxPath(config.mcPath);
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(config.screen)) {
    throw new Error('Invalid Minecraft screen name');
  }
  const logLines = Number.isInteger(config.logLines) ? config.logLines : 60;
  const screen = shellQuote(config.screen);
  const processLock = shellQuote(`${mcPath}/.mc-panel-java.lock`);
  let startCommand;
  if (config.startScript) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(config.startScript)) {
      throw new Error('Invalid Minecraft start script');
    }
    startCommand = `cd -- ${shellQuote(mcPath)} && screen -dmS ${screen} flock -n -E 73 ${processLock} ${shellQuote(`./${config.startScript}`)}`;
  } else {
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(config.forgeVer)) {
      throw new Error('Invalid Forge version');
    }
    startCommand = `cd -- ${shellQuote(mcPath)} && screen -dmS ${screen} flock -n -E 73 ${processLock} java @user_jvm_args.txt @libraries/net/minecraftforge/forge/${config.forgeVer}/unix_args.txt nogui`;
  }

  function consoleCommand(command) {
    return `screen -S ${screen} -X stuff ${shellQuote(`${command}\n`)}`;
  }

  function action(name, input = {}) {
    let command;
    switch (name) {
      case 'start':
        command = startCommand;
        break;
      case 'stop':
        command = consoleCommand('stop');
        break;
      case 'restart':
        command = `${consoleCommand('stop')}; sleep 10; ${startCommand}`;
        break;
      case 'save':
        command = consoleCommand('save-all');
        break;
      case 'say':
        command = consoleCommand(`say ${assertMessage(input.message)}`);
        break;
      case 'op':
      case 'deop':
        command = consoleCommand(`${name} ${assertPlayer(input.player)}`);
        break;
      case 'whitelist-add':
        command = consoleCommand(`whitelist add ${assertPlayer(input.player)}`);
        break;
      case 'whitelist-remove':
        command = consoleCommand(`whitelist remove ${assertPlayer(input.player)}`);
        break;
      case 'weather':
        command = consoleCommand(`weather ${assertEnum(input.weather, ['clear', 'rain', 'thunder'])}`);
        break;
      case 'time':
        command = consoleCommand(`time set ${assertEnum(input.time, ['day', 'night'])}`);
        break;
      case 'difficulty':
        command = consoleCommand(`difficulty ${assertEnum(input.difficulty, ['peaceful', 'easy', 'normal', 'hard'])}`);
        break;
      default:
        throw new MinecraftOperationError(
          'MINECRAFT_ACTION_UNSUPPORTED',
          'Unsupported Minecraft action',
        );
    }

    return { command, auditDetail: name };
  }

  return {
    action,
    statusCommand: "pgrep -f 'java.*nogui' >/dev/null && printf ONLINE || printf OFFLINE",
    logCommand: `tail -n ${Math.min(Math.max(logLines, 10), 500)} -- ${shellQuote(`${mcPath}/logs/latest.log`)}`,
  };
}

module.exports = { createMinecraftAdapter, MinecraftOperationError, shellQuote };
