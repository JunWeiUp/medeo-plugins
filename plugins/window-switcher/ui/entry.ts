// One script for all pages: the page says what it is. Each has what it needs and nothing else runs in it.
const pages: Record<string, () => Promise<unknown>> = {
  side: () => import('../src/pages/side.ts'), panel: () => import('../src/pages/panel.ts'), toast: () => import('../src/pages/toast.ts'), home: () => import('../src/pages/home.ts'), sheet: () => import('../src/pages/sheet.ts'), launch: () => import('../src/pages/launch.ts'),
};
void pages[document.documentElement.dataset.page ?? '']?.();
