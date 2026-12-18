import { createRoot } from "react-dom/client";
import { backend } from "./backend";
import { Desk } from "./desk/Desk";
import { Notch } from "./notch/Notch";
import { Settings } from "./settings/Settings";
import { Dock } from "./taskbar/Dock";
import { Wizard } from "./wizard/Wizard";
import "../../design/tokens.css";
import "./styles.css";

const views = { notch: Notch, desk: Desk, dock: Dock, settings: Settings, wizard: Wizard };
const View = views[backend.view.kind] ?? Settings;
document.documentElement.classList.add("theme-liquid", `view-${backend.view.kind}`);
if (backend.mock) document.documentElement.classList.add("mock");

createRoot(document.getElementById("root")!).render(<View />);
