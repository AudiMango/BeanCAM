import type {NextConfig} from 'next';
// Pages may only be framed by BeanCAM itself; API answers are never cached.
const security=[{key:'X-Frame-Options',value:'SAMEORIGIN'},{key:'Content-Security-Policy',value:"frame-ancestors 'self'"},{key:'X-Content-Type-Options',value:'nosniff'},{key:'Referrer-Policy',value:'same-origin'}];
const config:NextConfig={poweredByHeader:false,async headers(){return [{source:'/:path*',headers:security},{source:'/api/:path*',headers:[{key:'Cache-Control',value:'no-store'}]}]}};
export default config;
