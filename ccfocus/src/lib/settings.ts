export const MARKER = '.ccfocus/hook.js';

interface HookCmd {
  type: string;
  command?: string;
  [k: string]: unknown;
}
interface HookGroup {
  matcher?: string;
  hooks: HookCmd[];
  [k: string]: unknown;
}
type Settings = Record<string, any>;

const EVENTS: Array<[string, string]> = [
  ['Stop', 'stop'],
  ['Notification', 'notification'],
];

function ourEntry(arg: string): HookGroup {
  return {
    hooks: [
      {
        type: 'command',
        command: `node "$HOME/${MARKER}" ${arg} || true`,
        async: true,
      },
    ],
  };
}

/**
 * 一个 group 是否完全属于 ccfocus:hooks 为非空数组且每条命令都是含 MARKER 的字符串。
 * 注意三点防御:
 * - 非空校验:[].every() 空真,否则他人的空 group 会被误删
 * - typeof 校验:手改坏的非字符串 command 不能抛错
 * - 必须用 every 而非 some:用户若把我们的命令手动并入自己的 group(混合 group),
 *   该 group 不视为我们的——宁可留下重复条目,绝不删除用户内容
 */
function isOurs(g: HookGroup): boolean {
  return (
    Array.isArray(g.hooks) &&
    g.hooks.length > 0 &&
    g.hooks.every((h) => typeof h.command === 'string' && h.command.includes(MARKER))
  );
}

/** merge 写入 ccfocus hooks:不触碰他人配置,重复执行幂等。返回新对象,不修改入参。 */
export function addHooks(settings: Settings): Settings {
  const out: Settings = structuredClone(settings);
  out.hooks = out.hooks ?? {};
  for (const [event, arg] of EVENTS) {
    const current = out.hooks[event];
    // 事件值被手改成非数组:原样保留、跳过该事件,绝不覆盖用户数据
    if (current !== undefined && !Array.isArray(current)) continue;
    const groups: HookGroup[] = (current ?? []).filter((g: HookGroup) => !isOurs(g));
    groups.push(ourEntry(arg));
    out.hooks[event] = groups;
  }
  return out;
}

/** 移除所有 ccfocus hooks,清理遗留的空容器。返回新对象,不修改入参。 */
export function removeHooks(settings: Settings): Settings {
  const out: Settings = structuredClone(settings);
  if (!out.hooks) return out;
  for (const [event] of EVENTS) {
    if (!Array.isArray(out.hooks[event])) continue;
    const kept = out.hooks[event].filter((g: HookGroup) => !isOurs(g));
    if (kept.length > 0) out.hooks[event] = kept;
    else delete out.hooks[event];
  }
  if (Object.keys(out.hooks).length === 0) delete out.hooks;
  return out;
}
