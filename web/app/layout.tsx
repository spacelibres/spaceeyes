import type { ReactNode } from "react";
import { PreferencesProvider } from "./preferences";
import "./style.css";
import "./workspace.css";
import "./observation-ui.css";
import "./preferences.css";
export const metadata = {
  description: "探索太阳系天体、时间与轨迹的三维仿真工作区",
  icons: { icon: "/icon.svg" },
};
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <PreferencesProvider>{children}</PreferencesProvider>
      </body>
    </html>
  );
}
