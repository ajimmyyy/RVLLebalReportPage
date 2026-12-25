import App from './Workspace';
import {chatGPTSignInPath,chatGPTSignOutPath} from './chatgpt-auth';
export default function Page(){
 return <App signIn={chatGPTSignInPath('/')} signOut={chatGPTSignOutPath()}/>
}
