// Single UI bundle shared between the main Agent Monitor dashboard and the floating Dynamic Island pill.
import { startDashboard } from '../src/ui/dashboard.ts';
import { startIsland } from '../src/ui/island.ts';

if (document.body.dataset.page === 'island') {
  void startIsland();
} else {
  void startDashboard();
}
