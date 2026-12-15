import { render } from "preact";
import "./ui/style.css";
import { App } from "./ui/App";

const root = document.getElementById("app");
if (!root) throw new Error("Missing #app root element");
render(<App />, root);
