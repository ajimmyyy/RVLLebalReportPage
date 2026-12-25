import './ui/styles.css';
import './ui/dark.css';
import './globals.css';
export const metadata={title:'LabelFlow · RVL 標註管理',description:'RVL 標註管理工作台',robots:{index:false,follow:false}};
export default function Layout({children}:{children:React.ReactNode}) {
 return <html lang="zh-Hant"><body><div id="root">{children}</div></body></html>
}
