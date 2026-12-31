// One script for all pages. Each has what it needs: the panel would answer keys and messages in the other windows as well.
if (document.getElementById('toast')) void import('../src/pages/toast.ts');
else if (document.getElementById('targets')) void import('../src/targets-page.ts');
else if (document.getElementById('sync')) void import('../src/sync-page.ts');
else void import('../src/panel-page.ts');
