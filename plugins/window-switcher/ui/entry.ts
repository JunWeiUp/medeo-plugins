// One script for both pages. Each has what it needs: the panel would answer keys and messages in the other window as well.
if (document.getElementById('targets')) void import('../src/targets-page.ts');
else void import('../src/panel-page.ts');
