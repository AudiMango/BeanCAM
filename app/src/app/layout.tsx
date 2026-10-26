import './globals.css';
import './beanparts-theme.css';
import './step-viewer.css';
import './themes.css';
import './profiles.css';
import './toolpath-viewer.css';
export const metadata = { title: 'BeanCAM', description: 'Plate CAM for Team BEAN' };
export default function Layout({children}: {children: React.ReactNode}) { return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{__html:"try{if(!document.documentElement.dataset.theme){document.documentElement.dataset.theme=localStorage.getItem('beancam.theme')==='dark'?'dark':'light'}}catch(e){document.documentElement.dataset.theme='light'}"}}/></head><body>{children}</body></html>; }
