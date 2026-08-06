import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { DatabaseProvider } from "./db/DatabaseProvider";
import { createQueryClient } from "./query/queryClient";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root element");

const queryClient = createQueryClient();

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <DatabaseProvider>
        <App />
      </DatabaseProvider>
    </QueryClientProvider>
  </StrictMode>,
);
