export async function openAppNavigation(evaluate, waitFor, label) {
  await waitFor(`(() => {
    const button = [...document.querySelectorAll('[aria-label="打开应用功能"]')]
      .find((candidate) => candidate.getBoundingClientRect().width > 0);
    if (button) {
      button.click();
      return true;
    }
    const mobileTrigger = [...document.querySelectorAll('.mobile-menu')]
      .find((candidate) => candidate.getBoundingClientRect().width > 0);
    mobileTrigger?.click();
    return false;
  })()`)
  const item = `(() => [...document.querySelectorAll('.app-navigation-menu:not(.ant-dropdown-hidden) .ant-dropdown-menu-item')]
    .find((candidate) => candidate.textContent.trim() === ${JSON.stringify(label)} && candidate.getBoundingClientRect().width > 0) || null)()`
  await waitFor(`(() => {
    const menuItem = ${item};
    if (!menuItem) return false;
    menuItem.click();
    return true;
  })()`)
}

// Scripted callers take the same explicit destination as the composer.
export async function sendSelectedMessage(evaluate, text, files = [], mode = 'queue') {
  const result = await evaluate(`window.astraDesktop.getSnapshot().then(({ settings }) =>
    window.astraDesktop.sendMessage(${JSON.stringify(text)}, ${JSON.stringify(files)}, {
      workspaceId: settings.activeWorkspaceId, conversationId: settings.activeConversationId ?? null,
    }, ${JSON.stringify(mode)}))`)
  if (!result.ok) throw new Error(result.error)
}

export async function openDataImport(evaluate, waitFor) {
  await evaluate(`document.querySelector('button[aria-label="设置"]').click()`)
  const clickText = (selector, text) => waitFor(`(() => {
    const item = [...document.querySelectorAll(${JSON.stringify(selector)})]
      .find((entry) => entry.textContent.trim() === ${JSON.stringify(text)} && entry.getBoundingClientRect().width);
    item?.click();
    return Boolean(item);
  })()`)
  await clickText('.settings-tabs [role=tab]', '项目与数据')
  await clickText('.settings-tabs button', '打开数据导入')
}
