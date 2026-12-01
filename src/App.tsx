import {AppShell} from './app/AppShell';
import {AuthProvider} from './app/AuthContext';
import {RouteDirectoryPage} from './app/RouteDirectoryPage';
import {RouterProvider, useRouter} from './app/router';
import {ROUTES} from './app/routes';
import {DetectivePage} from './modules/detective';
import {StudentJoinPage} from './modules/roster';
import {SecretKeeperPage} from './modules/secret-keeper';
import {CreateSessionPage, WaitingPage} from './modules/session';
import {TeacherDashboardPage, TeacherSignInPage} from './modules/teacher';
import {RoomContentPage} from './modules/rooms/RoomContentPage';

function AppRoutes() {
  const {pathname} = useRouter();

  switch (pathname) {
    case ROUTES.home:
      return <RouteDirectoryPage />;
    case ROUTES.teacherSignIn:
      return <TeacherSignInPage />;
    case ROUTES.createSession:
      return <CreateSessionPage />;
    case ROUTES.teacherDashboard:
      return <TeacherDashboardPage />;
    case ROUTES.roomContent:
      return <RoomContentPage />;
    case ROUTES.studentJoin:
      return <StudentJoinPage />;
    case ROUTES.waiting:
      return <WaitingPage />;
    case ROUTES.detective:
      return <DetectivePage />;
    case ROUTES.secretKeeper:
      return <SecretKeeperPage />;
    default:
      return <RouteDirectoryPage />;
  }
}

export default function App() {
  return (
    <RouterProvider>
      <AuthProvider>
        <AppShell>
          <AppRoutes />
        </AppShell>
      </AuthProvider>
    </RouterProvider>
  );
}
