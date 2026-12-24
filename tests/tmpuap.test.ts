import {it,vi} from 'vitest';import {loadTrackerData} from '../src/lib/data';import {buildTrackerDataPayload} from '../src/lib/tracker-data-payload';
it('x',()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));const a:any=buildTrackerDataPayload(loadTrackerData('uap-disclosure',undefined)),b:any=buildTrackerDataPayload(loadTrackerData('uap-disclosure',undefined,'fr'));
for(const k of Object.keys(a))if(JSON.stringify(a[k])!==JSON.stringify(b[k]))console.log(k,JSON.stringify(a[k]).slice(0,600),'\n',JSON.stringify(b[k]).slice(0,600));});
