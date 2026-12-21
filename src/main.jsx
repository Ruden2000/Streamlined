import "@fontsource/fira-sans/latin-400.css";
import "@fontsource/fira-sans/latin-500.css";
import "@fontsource/fira-sans/latin-600.css";
import "@fontsource/fira-sans/latin-700.css";
import "./ui/glass.css";
import "./ui/desk.css";
import "./app.js";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App.jsx";

createRoot(document.getElementById("root")).render(<App />);
