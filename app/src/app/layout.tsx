import './globals.css';
import './base.css';
import './step-viewer.css';
import './themes.css';
import './profiles.css';
import './toolpath-viewer.css';
import './vibe.css';
export const metadata = {
  title: 'BeanCAM',
  description: 'Flat-plate CAM for CNC routers, by FRC Team 1833',
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{if(!document.documentElement.dataset.theme){document.documentElement.dataset.theme=localStorage.getItem('beancam.theme')==='light'?'light':'dark'}}catch(e){document.documentElement.dataset.theme='dark'}",
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
