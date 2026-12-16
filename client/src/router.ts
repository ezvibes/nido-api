// src/router.ts
import { createRouter, createWebHistory } from 'vue-router';
import { getAuth } from 'firebase/auth';
import ConcertsPage from './pages/ConcertsPage.vue';
import ConcertSyncPage from './pages/ConcertSyncPage.vue';
import { routeLoading } from './stores/routeLoading';
import { captureSessionAttribution, trackPageView } from './utils/analytics';
import HomePage from './views/HomePage.vue';
import LoginPage from './views/LoginPage.vue';
import ProfilePage from './views/ProfilePage.vue';
import SettingsPage from './views/SettingsPage.vue';
import AdminIngestionUploadsPage from './pages/AdminIngestionUploadsPage.vue';
import AdminVenuesPage from './pages/AdminVenuesPage.vue';
import AdminConcertsPage from './pages/AdminConcertsPage.vue';
import AdminWeeklyPicksPage from './pages/AdminWeeklyPicksPage.vue';
import AdminAgentSupervisorPage from './pages/AdminAgentSupervisorPage.vue';
import { isAdminEmail } from './utils/admin';

const routes = [
  {
    path: '/',
    name: 'Home',
    component: HomePage,
  },
  {
    path: '/login',
    name: 'Login',
    component: LoginPage,
  },
  {
    path: '/signup',
    redirect: '/login',
  },
  {
    path: '/register',
    redirect: '/login',
  },
  {
    path: '/signin',
    redirect: '/login',
  },
  {
    path: '/auth',
    redirect: '/login',
  },
  {
    path: '/submit',
    redirect: '/concerts#add-show',
  },
  {
    path: '/profile',
    name: 'Profile',
    component: ProfilePage,
    meta: { requiresAuth: true },
  },
  {
    path: '/settings',
    name: 'Settings',
    component: SettingsPage,
    meta: { requiresAuth: true },
  },
  {
    path: '/concerts',
    name: 'Concerts',
    component: ConcertsPage,
  },
  {
    path: '/concerts/:id',
    name: 'ConcertDetail',
    component: () => import('./pages/ConcertDetailPage.vue'),
  },
  {
    path: '/events',
    redirect: '/concerts',
  },
  {
    path: '/my-concerts',
    name: 'MyConcerts',
    component: () => import('./components/MyConcerts.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/my-submissions',
    name: 'MySubmissions',
    component: () => import('./pages/MySubmissionsPage.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/concert-sync',
    name: 'ConcertSync',
    component: ConcertSyncPage,
    meta: { requiresAuth: true, requiresAdmin: true },
  },
  {
    path: '/admin/concerts',
    name: 'AdminConcerts',
    component: AdminConcertsPage,
    meta: { requiresAuth: true, requiresAdmin: true },
  },
  {
    path: '/admin/ingestion/uploads',
    name: 'AdminIngestionUploads',
    component: AdminIngestionUploadsPage,
    meta: { requiresAuth: true, requiresAdmin: true },
  },
  {
    path: '/admin/venues',
    name: 'AdminVenues',
    component: AdminVenuesPage,
    meta: { requiresAuth: true, requiresAdmin: true },
  },
  {
    path: '/admin/weekly-picks',
    name: 'AdminWeeklyPicks',
    component: AdminWeeklyPicksPage,
    meta: { requiresAuth: true, requiresAdmin: true },
  },
  {
    path: '/admin/agents',
    alias: '/supervisor',
    name: 'AdminAgentSupervisor',
    component: AdminAgentSupervisorPage,
    meta: { requiresAuth: true, requiresAdmin: true },
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/concerts',
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, _from, savedPosition) {
    if (savedPosition) {
      return savedPosition;
    }
    if (to.hash) {
      return {
        el: to.hash,
        behavior: 'smooth',
      };
    }
    return { top: 0 };
  },
});

router.beforeEach((to, _from, next) => {
  captureSessionAttribution();
  routeLoading.value = true;
  const requiresAuth = to.matched.some((record) => record.meta.requiresAuth);
  const requiresAdmin = to.matched.some(
    (record) => (record.meta as any).requiresAdmin,
  );
  const isAuthenticated = getAuth().currentUser;

  if (to.path === '/login' && isAuthenticated) {
    next('/concerts');
    return;
  }

  if (to.path === '/' && isAuthenticated) {
    next('/concerts');
    return;
  }

  if (requiresAuth && !isAuthenticated) {
    next('/login');
    return;
  }

  if (requiresAdmin) {
    const email = getAuth().currentUser?.email;
    if (!isAdminEmail(email)) {
      next('/concerts');
      return;
    }
  }

  next();
});

router.afterEach((to) => {
  routeLoading.value = false;
  void trackPageView(
    to.fullPath,
    typeof to.name === 'string' ? to.name : undefined,
  );
});

router.onError(() => {
  routeLoading.value = false;
});

export default router;
