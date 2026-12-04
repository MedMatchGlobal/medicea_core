// Minimal types for unpdf (this project's TypeScript module resolution does not read the package's export map).
declare module 'unpdf'{
 export function getDocumentProxy(data:Uint8Array):Promise<unknown>;
 export function extractText(document:unknown,options?:{mergePages?:boolean}):Promise<{totalPages:number;text:string|string[]}>;
}
