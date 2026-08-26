import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";
import Settings from "./pages/Settings";
import Dashboard from "./pages/Dashboard";
import Onboarding from "./pages/Onboarding";
import VideoUpload from "./pages/VideoUpload";
import ReviewQueue from "./pages/ReviewQueue";
import DraftDetail from "./pages/DraftDetail";
import SocialConnections from "./pages/SocialConnections";
import Scheduling from "./pages/Scheduling";
import Analytics from "./pages/Analytics";
import ShoppableVideo from "./pages/ShoppableVideo";
import AdminPanel from "./pages/AdminPanel";
import Pricing from "./pages/Pricing";
import AIChatCompanion from "./pages/AIChatCompanion";
import LiveStream from "./pages/LiveStream";
import ImageStitch from "./pages/ImageStitch";
import ConnectedDevices from "./pages/ConnectedDevices";

function Router() {
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/pricing" component={Pricing} />
      <Route path="/settings" component={Settings} />
      <Route path="/onboarding" component={Onboarding} />
      <Route path="/dashboard" component={Dashboard} />
      <Route path="/upload" component={VideoUpload} />
      <Route path="/review" component={ReviewQueue} />
      <Route path="/review/:id" component={DraftDetail} />
      <Route path="/social" component={SocialConnections} />
      <Route path="/scheduling" component={Scheduling} />
      <Route path="/analytics" component={Analytics} />
      <Route path="/shoppable" component={ShoppableVideo} />
      <Route path="/admin" component={AdminPanel} />
      <Route path="/chat" component={AIChatCompanion} />
      <Route path="/livestream" component={LiveStream} />
      <Route path="/imagestitch" component={ImageStitch} />
      <Route path="/devices" component={ConnectedDevices} />
      <Route path="/404" component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="dark">
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
