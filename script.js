const KEY='carepoint_clinic_v1',$=id=>document.getElementById(id),DAYS=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'],ACTIVE=['Booked','Arrived','In consultation'];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`),uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);

// India time, whatever the device timezone is
const ist=()=>new Date(Date.now()+19800000).toISOString(),today=()=>ist().slice(0,10),nowMin=()=>mins(ist().slice(11,16));
const mins=t=>+t.slice(0,2)*60+ +t.slice(3,5),hm=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
const at=(d,t)=>Date.parse(`${d}T${t}:00+05:30`),weekday=d=>new Date(d+'T12:00:00Z').getUTCDay(),over=(a,b,c,d)=>a<d&&c<b;
const LISTS=['patients','departments','doctors','appointments','leaves','holidays','breaks','blocks'];

const store=(()=>{
  try{localStorage.setItem('__t','1');localStorage.removeItem('__t');return localStorage}
  catch(e){const m={};return{temp:true,getItem:k=>k in m?m[k]:null,setItem:(k,v)=>{m[k]=String(v)},removeItem:k=>{delete m[k]}}}
})();

const DEFAULTS=[
  ['General Medicine','Dr. Anitha Raman','MBBS, MD',300],
  ['Paediatrics','Dr. Karthik Subramanian','MBBS, DCH',350],
  ['Cardiology','Dr. Meera Nair','MBBS, DM',600],
  ['Orthopaedics','Dr. Suresh Kumar','MBBS, MS',450],
  ['Dermatology','Dr. Priya Venkatesh','MBBS, DDVL',400],
  ['Gynaecology','Dr. Lakshmi Iyer','MBBS, DGO',450],
  ['ENT','Dr. Arjun Menon','MBBS, MS',400]
];

function seed(d){
  if(d.seeded)return;
  DEFAULTS.forEach(([dn,name,qual,fee],i)=>{
    let dep=d.departments.find(x=>x.name.toLowerCase()===dn.toLowerCase());
    if(!dep)d.departments.push(dep={id:'dep'+i,name:dn,desc:''});
    if(!d.doctors.some(x=>x.id==='doc'+i))d.doctors.push({id:'doc'+i,name,deptId:dep.id,spec:dn,qual,fee,duration:15,lang:'Tamil, English',pin:'',active:true,week:DAYS.map((_,w)=>w?'09:00-13:00,17:00-20:00':'')})
  });
  d.seeded=true
}

let db,role=null,me='',resId='',damaged=false;

function parseRanges(s){
  const out=[];
  for(const part of String(s).split(',').map(x=>x.trim()).filter(Boolean)){
    const m=/^([01]\d|2[0-3]):([0-5]\d)\s*-\s*([01]\d|2[0-3]):([0-5]\d)$/.exec(part);
    if(!m)return null;
    const a=+m[1]*60+ +m[2],b=+m[3]*60+ +m[4];
    if(a>=b||out.some(r=>over(a,b,r[0],r[1])))return null;
    out.push([a,b])
  }
  return out.sort((x,y)=>x[0]-y[0])
}

function load(){
  const raw=store.getItem(KEY);
  let d={};
  try{d=raw?JSON.parse(raw):{};if(!d||typeof d!=='object')throw 0}
  catch(e){store.setItem(KEY+'_corrupt',raw);store.removeItem(KEY);damaged=true;d={}}
  LISTS.forEach(k=>d[k]=Array.isArray(d[k])?d[k].filter(x=>x&&typeof x==='object'):[]);
  seed(d);
  d.settings={lead:30,cancel:2,buffer:5,...d.settings};
  d.doctors.forEach(x=>{
    if(!x.week){
      const days=String(x.days||'').toLowerCase().split(',').map(s=>s.trim().slice(0,3)).filter(Boolean);
      x.week=DAYS.map(n=>!days.length||days.includes(n.toLowerCase())?`${x.from||'09:00'}-${x.to||'13:00'}`:'')
    }
    x.duration=+x.duration||15;
    x.active=x.active!==false
  });
  d.appointments.forEach(a=>{a.dur=a.dur||d.doctors.find(x=>x.id===a.doctorId)?.duration||15;a.history=a.history||[]});
  return d
}

function toast(msg){
  const t=$('toast');
  t.textContent=msg;
  t.style.display='block';
  clearTimeout(window.tt);
  window.tt=setTimeout(()=>t.style.display='none',3500)
}

// every change re-reads storage first so another tab's bookings are respected
function commit(fn,ok){
  db=load();
  const err=fn();
  if(err){db=load();toast(err);renderAll();return false}
  try{store.setItem(KEY,JSON.stringify(db))}
  catch(e){toast('Could not save: browser storage is full or blocked.');db=load();return false}
  renderAll();
  if(ok)toast(ok);
  return true
}

const by=(k,id)=>db[k].find(x=>x.id===id),nameOf=(k,id)=>by(k,id)?.name||'Unknown';
const isHoliday=d=>db.holidays.some(h=>h.date===d),onLeave=(id,d)=>db.leaves.some(l=>l.doctorId===id&&d>=l.from&&d<=l.to);

function slots(doc,date,{skip,walkin}={}){
  const out=[];
  if(!doc||!doc.active||!date||date<today()||isHoliday(date)||onLeave(doc.id,date))return out;
  const dur=doc.duration,buf=+db.settings.buffer,breaks=db.breaks.map(b=>[mins(b.from),mins(b.to)]);
  const busy=db.appointments.filter(a=>a.id!==skip&&a.doctorId===doc.id&&a.date===date&&a.status!=='Cancelled');
  const blocks=db.blocks.filter(b=>b.doctorId===doc.id&&b.date===date);
  for(const [from,to] of parseRanges(doc.week[weekday(date)]||'')||[])
    for(let t=from;t+dur<=to;){
      const br=breaks.find(b=>over(t,t+dur,b[0],b[1]));
      if(br){t=br[1];continue}
      const free=!busy.some(a=>over(t,t+dur+buf,mins(a.time),mins(a.time)+a.dur+buf))&&!blocks.some(b=>over(t,t+dur,mins(b.from),mins(b.to)));
      const lead=(at(date,hm(t))-Date.now())/60000;
      if(free&&lead>0&&(walkin||lead>=+db.settings.lead))out.push(hm(t));
      t+=dur+buf
    }
  return out
}

function token(dept,date){
  const p=(nameOf('departments',dept).match(/(^|\s)\S/g)||['C']).join('').replace(/\s/g,'').toUpperCase().slice(0,2);
  const used=db.appointments.filter(a=>a.date===date&&String(a.token).startsWith(p+'-')).map(a=>+a.token.split('-')[1]||0);
  return p+'-'+String(Math.max(0,...used)+1).padStart(3,'0')
}

const note=(a,text)=>a.history.push({when:ist().slice(0,16).replace('T',' '),by:role,text});
const clash=(pid,date,time,dur,skip)=>db.appointments.some(a=>a.id!==skip&&a.patientId===pid&&a.date===date&&a.status!=='Cancelled'&&over(mins(time),mins(time)+dur,mins(a.time),mins(a.time)+a.dur));

function patientError(p,id){
  if(!/^[\p{L}\p{M} .'-]{2,70}$/u.test(p.name))return 'Enter a valid patient name (letters only, at least 2).';
  if(!(Number.isInteger(p.age)&&p.age>=0&&p.age<=120))return 'Age must be a whole number from 0 to 120.';
  if(!p.gender)return 'Select a gender.';
  if(!/^[6-9]\d{9}$/.test(p.phone))return 'Enter a 10-digit mobile number starting with 6, 7, 8 or 9.';
  if(p.email&&!/^\S+@\S+\.\S+$/.test(p.email))return 'Enter a valid email or leave it blank.';
  if(db.patients.some(x=>x.phone===p.phone&&x.id!==id))return 'This mobile number is already registered.'
}

/* rendering */
const btn=(act,id,label,cls='secondary')=>`<button type="button" class="${cls} small" data-act="${act}" data-id="${esc(id)}">${label}</button>`;
const table=(rows,heads)=>rows.length?`<table><thead><tr>${heads.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`:'<div class="empty">No records to show.</div>';

function fill(id,list,first){
  const el=$(id),v=el.value;
  el.innerHTML=`<option value="">${first}</option>`+list.map(([v,l])=>`<option value="${esc(v)}">${esc(l)}</option>`).join('');
  if(list.some(x=>x[0]===v))el.value=v
}

const match=(q,...v)=>v.join(' ').toLowerCase().includes($(q).value.trim().toLowerCase());

function actions(a){
  if(role==='patient')return btn('slip',a.id,'View / Print')+(a.status==='Booked'?btn('cancel',a.id,'Cancel','danger'):'');
  let h=btn('slip',a.id,'View / Print')+(role==='doctor'?btn('details',a.id,'Patient details'):'');
  const due=a.date<=today(),staff=role!=='doctor';
  if(due&&a.status==='Booked')h+=btn('Arrived',a.id,'Check in');
  if(due&&a.status==='Arrived')h+=btn('In consultation',a.id,'Start consultation');
  if(due&&a.status==='In consultation')h+=btn('Completed',a.id,'Complete');
  if(due&&['Booked','Arrived'].includes(a.status))h+=btn('No-show',a.id,'No-show','danger');
  if(staff&&['Booked','Arrived'].includes(a.status))h+=btn('cancel',a.id,'Cancel','danger');
  if(staff&&a.status==='Booked')h+=btn('resched',a.id,'Reschedule');
  return h
}

const apptTable=list=>table(
  list.sort((x,y)=>(x.date+x.time).localeCompare(y.date+y.time)).map(a=>[esc(a.token),esc(nameOf('patients',a.patientId)),esc(nameOf('doctors',a.doctorId)),`${esc(a.date)} ${esc(a.time)}`,`<span class="tag">${esc(a.status)}</span>${a.walkin?' walk-in':''}`,actions(a)]),
  ['Token','Patient','Doctor','Date / Time','Status','Actions']
);

function renderAll(){
  const A=db.appointments,T=today(),count=s=>A.filter(a=>a.status===s).length;
  Object.entries({
    mPatients:db.patients.length,
    mDoctors:db.doctors.length,
    mDepartments:db.departments.length,
    mAppointments:A.length,
    mToday:A.filter(a=>a.date===T&&a.status!=='Cancelled').length,
    mBooked:count('Booked'),
    mCompleted:count('Completed'),
    mCancelled:count('Cancelled'),
    mNoShow:count('No-show'),
    mAvailable:db.doctors.filter(d=>slots(d,T,{walkin:true}).length).length
  }).forEach(([k,v])=>$(k).textContent=v);

  const depts=db.departments.map(d=>[d.id,d.name]),docs=db.doctors.map(d=>[d.id,d.name]);
  fill('docDept',depts,'Select department');
  fill('docDeptFilter',depts,'All departments');
  fill('aDept',depts,'Select department');
  fill('aPatient',db.patients.map(p=>[p.id,`${p.name} (${p.phone})`]),'Select patient');
  ['leaveDoc','blockDoc','wDoc'].forEach(i=>fill(i,docs,'Select doctor'));
  fill('appointmentDoctor',docs,'All doctors');
  fillDoctors();

  $('recent').innerHTML=table(A.slice().sort((x,y)=>String(y.created).localeCompare(String(x.created))).slice(0,5).map(a=>[esc(a.token),esc(nameOf('patients',a.patientId)),esc(nameOf('doctors',a.doctorId)),`${esc(a.date)} ${esc(a.time)}`,esc(a.status)]),['Token','Patient','Doctor','Date / Time','Status']);
  $('patientTable').innerHTML=table(db.patients.filter(p=>match('patientSearch',p.name,p.phone,p.email)).map(p=>[esc(p.name),esc(p.age),esc(p.phone),esc(p.gender),btn('editPatient',p.id,'Edit')+(role==='admin'?btn('delPatient',p.id,'Delete','danger'):'')]),['Name','Age','Mobile','Gender','Actions']);
  $('deptTable').innerHTML=table(db.departments.map(d=>[esc(d.name),esc(d.desc),btn('editDept',d.id,'Edit')+btn('delDept',d.id,'Delete','danger')]),['Department','Description','Actions']);

  const f=$('docDeptFilter').value;
  $('doctorTable').innerHTML=table(db.doctors.filter(d=>(!f||d.deptId===f)&&match('doctorSearch',d.name,d.spec,d.lang)).map(d=>[esc(d.name)+(d.active?'':' (inactive)'),esc(nameOf('departments',d.deptId)),esc(d.spec),d.week.map((w,i)=>w?`${DAYS[i]} ${esc(w)}`:'').filter(Boolean).join('<br>'),'₹'+esc(d.fee),btn('editDoctor',d.id,'Edit')+btn('delDoctor',d.id,'Delete','danger')]),['Doctor','Department','Specialisation','Weekly schedule','Fee','Actions']);
  $('leaveTable').innerHTML=table(db.leaves.map(l=>[esc(nameOf('doctors',l.doctorId)),esc(l.from),esc(l.to),btn('delLeaves',l.id,'Remove','danger')]),['Doctor','From','To','Action']);
  $('holidayTable').innerHTML=table(db.holidays.map(h=>[esc(h.date),esc(h.name),btn('delHolidays',h.id,'Remove','danger')]),['Date','Holiday','Action']);
  $('breakTable').innerHTML=table(db.breaks.map(b=>[esc(b.from),esc(b.to),btn('delBreaks',b.id,'Remove','danger')]),['From','To','Action']);
  $('blockTable').innerHTML=table(db.blocks.map(b=>[esc(nameOf('doctors',b.doctorId)),esc(b.date),`${esc(b.from)}-${esc(b.to)}`,btn('delBlocks',b.id,'Unblock','danger')]),['Doctor','Date','Time','Action']);

  const st=$('appointmentFilter').value,dc=$('appointmentDoctor').value,dt=$('appointmentDate').value;
  $('appointmentTable').innerHTML=apptTable(A.filter(a=>(st==='all'||a.status===st)&&(!dc||a.doctorId===dc)&&(!dt||a.date===dt)&&match('appointmentSearch',a.token,nameOf('patients',a.patientId),by('patients',a.patientId)?.phone,nameOf('doctors',a.doctorId))));
  $('historyTable').innerHTML=table(A.filter(a=>a.status==='Cancelled').map(a=>{
    const h=a.history.filter(x=>x.text.startsWith('Cancelled')).pop()||{};
    return [esc(a.token),esc(nameOf('patients',a.patientId)),`${esc(a.date)} ${esc(a.time)}`,esc(a.cancelReason||'-'),esc(h.when||'-'),esc(h.by||'-')]
  }),['Token','Patient','Appointment','Reason','Cancelled at','By']);
  $('queueTable').innerHTML=apptTable(A.filter(a=>a.date===T&&a.status!=='Cancelled'));
  renderPatient();
  renderRoles()
}

function renderRoles(){
  const A=db.appointments,T=today(),set=(i,n)=>$(i).textContent=n,day=A.filter(a=>a.date===T&&a.status!=='Cancelled'),n=(l,...s)=>l.filter(a=>s.includes(a.status)).length;
  set('hiAdmin','Welcome, Administrator');
  set('hiDesk','Welcome, Receptionist');
  set('overview',`${db.holidays.length} holidays, ${db.breaks.length} daily breaks and ${db.leaves.length} leave entries are set.`);
  set('rToday',day.length);
  set('rWaiting',n(day,'Booked','Arrived'));
  set('rArrived',n(day,'Arrived'));
  set('rConsult',n(day,'In consultation'));
  set('rDone',n(day,'Completed'));
  $('rQueue').innerHTML=apptTable([...day]);
  $('rUpcoming').innerHTML=apptTable(A.filter(a=>a.date>T&&ACTIVE.includes(a.status)));

  const tally=(label,groups)=>table(groups.map(([name,l])=>[esc(name),l.length,n(l,'Completed'),n(l,'Cancelled'),n(l,'No-show')]),[label,'Total','Completed','Cancelled','No-show']);
  $('repStatus').innerHTML=table([...ACTIVE,'Completed','Cancelled','No-show'].map(s=>[s,n(A,s)]),['Status','Count']);
  $('repDoctor').innerHTML=tally('Doctor',db.doctors.map(d=>[d.name,A.filter(a=>a.doctorId===d.id)]));
  $('repDept').innerHTML=tally('Department',db.departments.map(d=>[d.name,A.filter(a=>a.deptId===d.id)]));

  const d=by('doctors',me),own=d?A.filter(a=>a.doctorId===me):[],mine=own.filter(a=>a.date===T&&a.status!=='Cancelled'),later=own.filter(a=>a.date>T&&ACTIVE.includes(a.status));
  set('hiDoc',d?`Welcome, ${d.name}`:'Welcome, Doctor');
  $('profile').innerHTML=d?[
    ['Department',nameOf('departments',d.deptId)],
    ['Specialisation',d.spec],
    ['Qualification',d.qual],
    ['Languages',d.lang],
    ['Consultation',`${d.duration} minutes, ₹${d.fee}`],
    ['Weekly hours',d.week.map((w,i)=>w?DAYS[i]+' '+w:'').filter(Boolean).join('; ')]
  ].map(([k,v])=>`<p><span class="muted">${k}</span><br><b>${esc(v||'-')}</b></p>`).join(''):'';
  set('dToday',mine.length);
  set('dWaiting',n(mine,'Booked','Arrived'));
  set('dConsult',n(mine,'In consultation'));
  set('dDone',n(own,'Completed'));
  set('dUpcoming',later.length);
  $('dTodayTable').innerHTML=apptTable([...mine]);
  $('mineTable').innerHTML=apptTable(own.filter(a=>a.date>=T&&ACTIVE.includes(a.status)));
  $('dHistTable').innerHTML=apptTable(own.filter(a=>a.date<T||!ACTIVE.includes(a.status)));

  // remove data from pages this role may not open
  document.querySelectorAll('.page').forEach(s=>{
    if(ALLOWED[role]?.includes(s.id.slice(5)))return;
    s.querySelectorAll('.tablewrap,#deptTable,#recent,#profile,select[id^=a],#wDoc,#blockDoc,#leaveDoc').forEach(x=>{if(!['appointmentFilter'].includes(x.id))x.innerHTML=''});
    s.querySelectorAll('.metric').forEach(x=>x.textContent=0)
  })
}

function showDetails(a){
  const p=by('patients',a.patientId)||{},past=db.appointments.filter(x=>x.patientId===a.patientId&&x.doctorId===a.doctorId);
  $('infoBody').innerHTML='<h2>Patient details</h2>'
    +[['Name',p.name],['Age',p.age],['Gender',p.gender],['Mobile',p.phone],['Email',p.email||'-'],['Reason',a.reason]].map(([k,v])=>`<p><b>${k}:</b> ${esc(v)}</p>`).join('')
    +'<h3>Visits with you</h3>'
    +past.map(x=>`<p>${esc(x.date)} ${esc(x.time)}, ${esc(x.status)}</p>`).join('');
  $('infoBox').showModal()
}

function signOut(){
  role=null;
  me='';
  document.querySelectorAll('dialog').forEach(d=>d.close());
  document.querySelectorAll('main form').forEach(f=>f.reset());
  ['patientSearch','doctorSearch','appointmentSearch','appointmentDate','deptId','doctorId','patientId'].forEach(i=>$(i).value='');
  ['printArea','slipBody','infoBody','who'].forEach(i=>$(i).innerHTML='');
  stopResched();
  renderAll();
  $('login').hidden=false
}

function fillDoctors(){
  fill('aDoctor',db.doctors.filter(d=>!$('aDept').value||d.deptId===$('aDept').value).map(d=>[d.id,d.name]),'Select doctor')
}

function findTimes(say){
  const d=by('doctors',$('aDoctor').value),date=$('aDate').value,list=slots(d,date,{skip:resId});
  fill('aSlot',list.map(t=>[t,t+' - '+hm(mins(t)+d.duration)]),list.length?'Select a time slot':'No available slots');
  if(say)toast(!d||!date?'Select a doctor and date first.':list.length?`${list.length} slots available.`:date<today()?'Past dates cannot be booked.':isHoliday(date)?'The clinic is closed for a holiday.':onLeave(d.id,date)?'The doctor is on leave.':'No available slots on this date.')
}

function loadSettings(){
  ['Lead','Cancel','Buffer'].forEach(k=>$('s'+k).value=db.settings[k.toLowerCase()])
}

const ALLOWED={
  patient:['pbook','pmine'],
  admin:['dashboard','patients','departments','doctors','appointments','reception','reports','settings'],
  receptionist:['rdash','patients','appointments','reception'],
  doctor:['ddash','mine','dhist']
};
const STATUS=['Arrived','In consultation','Completed','No-show'];
const CAN={
  patient:['slip','cancel'],
  receptionist:['editPatient','slip','cancel','resched','delBlocks',...STATUS],
  doctor:['slip','details',...STATUS]
};
const CAN_FORM={
  patient:['bookForm','cancelForm'],
  receptionist:['patientForm','appointmentForm','walkinForm','cancelForm','blockForm'],
  doctor:[]
};
const may=(name,id)=>role==='admin'||!!(CAN[role]?.includes(name)&&(role!=='doctor'||by('appointments',id)?.doctorId===me)&&(role!=='patient'||by('appointments',id)?.patientId===me));

function showPage(n){
  if(!ALLOWED[role]?.includes(n))return toast('Your role cannot open that page.');
  document.querySelectorAll('.page').forEach(x=>x.classList.toggle('active',x.id==='page-'+n));
  document.querySelectorAll('nav button').forEach(b=>{b.classList.toggle('active',b.dataset.page===n);b.hidden=!ALLOWED[role].includes(b.dataset.page)});
  if(n==='settings')loadSettings();
  renderAll()
}

function clearPatientForm(){$('patientId').value='';$('patientFormTitle').textContent='Register patient'}
function clearDoctorForm(){$('doctorId').value=''}

function stopResched(){
  resId='';
  $('resNote').hidden=true;
  $('appointmentForm').reset();
  $('aPatient').disabled=false;
  fillDoctors();
  findTimes()
}

function showSlip(a){
  const p=by('patients',a.patientId),d=by('doctors',a.doctorId),
  html=`<h2>CarePoint Clinic</h2><h3>Appointment slip</h3>`
    +[['Token',a.token],['Status',a.status],['Patient',p?.name],['Mobile',p?.phone],['Doctor',d?.name],['Department',nameOf('departments',a.deptId)],['Date and time',`${a.date} at ${a.time} (IST)`],['Fee','₹'+(a.fee??d?.fee??0)],['Reason',a.reason]].map(([k,v])=>`<p><b>${k}:</b> ${esc(v)}</p>`).join('')
    +'<p>Please arrive 10 minutes before your appointment.</p>';
  $('printArea').innerHTML=html;
  $('slipBody').innerHTML=html;
  $('slipBox').showModal()
}

function book(patientId,doc,date,time,reason,walkin){
  if(!slots(doc,date,{walkin}).includes(time))return 'That slot is no longer available. Find slots again.';
  if(clash(patientId,date,time,doc.duration))return 'This patient already has an overlapping appointment.';
  const a={id:uid(),patientId,doctorId:doc.id,deptId:doc.deptId,date,time,dur:doc.duration,fee:doc.fee,reason,token:token(doc.deptId,date),status:walkin?'Arrived':'Booked',walkin,created:new Date().toISOString(),history:[]};
  note(a,walkin?'Walk-in':'Booked');
  db.appointments.push(a);
  book.last=a
}

const hit=(test)=>{
  const n=db.appointments.filter(a=>ACTIVE.includes(a.status)&&a.date>=today()&&test(a)).length;
  return n?`${n} active appointment(s) fall in that period. Reschedule or cancel them first.`:''
};
const inRange=(a,from,to)=>over(mins(a.time),mins(a.time)+a.dur,mins(from),mins(to));

let pick='';

function renderPatient(){
  fill('qDept',db.departments.map(d=>[d.id,d.name]),'All departments');
  fill('qDoc',db.doctors.filter(d=>d.active&&(!$('qDept').value||d.deptId===$('qDept').value)).map(d=>[d.id,`${d.name}, ${nameOf('departments',d.deptId)} (₹${d.fee})`]),'Select doctor');
  const d=by('doctors',$('qDoc').value),list=slots(d,$('qDate').value);
  if(!list.includes(pick))pick='';
  $('qSlots').innerHTML=list.length
    ?list.map(t=>`<button type="button" data-slot="${t}" class="${t===pick?'on':''}" aria-pressed="${t===pick}">${t}</button>`).join('')
    :`<span class="muted">${d?'No free slots on this date. Try another day (Sundays are off for default doctors).':'Select a doctor to see slots.'}</span>`;
  $('pTable').innerHTML=role==='patient'?apptTable(db.appointments.filter(a=>a.patientId===me)):''
}

/* forms */
const v=id=>$(id).value.trim();

const FORMS={
  loginForm(e){
    const r=v('lRole'),pass=$('lPass').value;
    db=load();
    if(r==='patient'){
      const phone=v('lPhone');
      let p;
      if(!commit(()=>{
        let x=db.patients.find(y=>y.phone===phone);
        if(!x){
          x={id:uid(),name:v('lName'),age:v('lAge')===''?NaN:+v('lAge'),gender:v('lGender'),phone,email:'',type:'New patient'};
          const err=patientError(x);
          if(err)return err;
          db.patients.push(x)
        }
        p=x
      }))return;
      role=r;
      me=p.id;
      $('login').hidden=true;
      e.reset();
      $('lDocBox').hidden=true;
      $('lPatBox').hidden=false;
      $('who').textContent=p.name;
      $('qDate').value=today();
      pick='';
      return showPage('pbook')
    }
    if(pass!==(r==='doctor'?by('doctors',$('lDoc').value)?.pin||'doctor123':{admin:'admin123',receptionist:'reception123'}[r]))return toast('Wrong demo password, or no doctor selected.');
    if(r==='doctor'&&!by('doctors',$('lDoc').value))return toast('Select a doctor. The Admin must add doctors first.');
    role=r;
    me=r==='doctor'?$('lDoc').value:'';
    $('login').hidden=true;
    $('lPass').value='';
    $('who').textContent=r==='doctor'?nameOf('doctors',me):r;
    stopResched();
    showPage(ALLOWED[r][0])
  },

  patientForm(e){
    const id=$('patientId').value,p={id:id||uid(),name:v('pName'),age:v('pAge')===''?NaN:+v('pAge'),gender:v('pGender'),phone:v('pPhone'),email:v('pEmail'),type:v('pType')};
    if(commit(()=>{
      const err=patientError(p,id);
      if(err)return err;
      const i=db.patients.findIndex(x=>x.id===p.id);
      i<0?db.patients.push(p):db.patients[i]={...db.patients[i],...p}
    },'Patient saved.')){e.reset();clearPatientForm()}
  },

  deptForm(e){
    const id=$('deptId').value,d={id:id||uid(),name:v('dName'),desc:v('dDesc')};
    if(commit(()=>{
      if(!d.name)return 'Enter a department name.';
      if(db.departments.some(x=>x.id!==id&&x.name.toLowerCase()===d.name.toLowerCase()))return 'Department already exists.';
      const i=db.departments.findIndex(x=>x.id===d.id);
      i<0?db.departments.push(d):db.departments[i]=d
    },'Department saved.')){e.reset();$('deptId').value=''}
  },

  doctorForm(e){
    const id=$('doctorId').value,d={id:id||uid(),name:v('docName'),deptId:v('docDept'),spec:v('docSpec'),qual:v('docQual'),fee:+v('docFee'),duration:+v('docDuration'),lang:v('docLang'),pin:$('docPin').value,active:$('docActive').checked,week:DAYS.map((_,i)=>v('wk'+i))};
    if(commit(()=>{
      if(!(d.duration>=5&&d.duration<=180))return 'Duration must be 5 to 180 minutes.';
      if(!d.name||!by('departments',d.deptId))return 'Enter the doctor name and department.';
      if(d.week.some(w=>!parseRanges(w)))return 'Use times like 09:00-13:00,17:00-19:00 with no overlaps.';
      if(d.active&&!d.week.some(Boolean))return 'Add hours for at least one day.';
      const i=db.doctors.findIndex(x=>x.id===d.id);
      if(i<0)db.doctors.push(d);
      else{
        db.doctors[i]=d;
        const bad=db.appointments.filter(a=>a.doctorId===id&&ACTIVE.includes(a.status)&&a.date>=today()&&!(d.active&&(parseRanges(d.week[weekday(a.date)])||[]).some(r=>mins(a.time)>=r[0]&&mins(a.time)+a.dur<=r[1])));
        if(bad.length)return `${bad.length} active appointment(s) would fall outside this schedule. Reschedule or cancel them first.`
      }
    },'Doctor saved.')){e.reset();clearDoctorForm()}
  },

  leaveForm(e){
    const l={id:uid(),doctorId:v('leaveDoc'),from:v('leaveFrom'),to:v('leaveTo')};
    if(commit(()=>{
      if(!l.doctorId||!l.from||!l.to||l.to<l.from)return 'Choose a doctor and a valid date range.';
      const h=hit(a=>a.doctorId===l.doctorId&&a.date>=l.from&&a.date<=l.to);
      if(h)return h;
      db.leaves.push(l)
    },'Leave added.'))e.reset()
  },

  holidayForm(e){
    const h={id:uid(),date:v('hDate'),name:v('hName')};
    if(commit(()=>{
      if(!h.date||!h.name)return 'Enter the date and name.';
      if(isHoliday(h.date))return 'That holiday already exists.';
      const x=hit(a=>a.date===h.date);
      if(x)return x;
      db.holidays.push(h)
    },'Holiday added.'))e.reset()
  },

  breakForm(e){
    const b={id:uid(),from:v('bFrom'),to:v('bTo')};
    if(commit(()=>{
      if(!b.from||!b.to||b.to<=b.from)return 'Break end must be after its start.';
      const x=hit(a=>inRange(a,b.from,b.to));
      if(x)return x;
      db.breaks.push(b)
    },'Daily break added.'))e.reset()
  },

  blockForm(e){
    const b={id:uid(),doctorId:v('blockDoc'),date:v('blockDate'),from:v('blockFrom'),to:v('blockTo')};
    if(commit(()=>{
      if(!b.doctorId||b.date<today()||!b.from||b.to<=b.from)return 'Choose a doctor, a current or future date and a valid time range.';
      const x=hit(a=>a.doctorId===b.doctorId&&a.date===b.date&&inRange(a,b.from,b.to));
      if(x)return x;
      db.blocks.push(b)
    },'Time blocked.'))e.reset()
  },

  walkinForm(e){
    const p={id:uid(),name:v('wName'),age:v('wAge')===''?NaN:+v('wAge'),gender:v('wGender'),phone:v('wPhone'),email:'',type:'New patient'},reason=v('wReason');
    if(commit(()=>{
      let old=db.patients.find(x=>x.phone===p.phone);
      if(old&&old.name.toLowerCase()!==p.name.toLowerCase())return `This mobile number is registered to ${old.name}.`;
      if(!old){const err=patientError(p);if(err)return err}
      if(reason.length<10)return 'Reason needs at least 10 characters.';
      const d=by('doctors',$('wDoc').value),time=slots(d,today(),{walkin:true}).find(t=>!old||!clash(old.id,today(),t,d.duration));
      if(!time)return 'This doctor has no free slot left today.';
      if(!old)db.patients.push(old=p);
      return book(old.id,d,today(),time,reason,true)
    },'Walk-in added to the queue.')){e.reset();showSlip(book.last)}
  },

  appointmentForm(){
    const doc=v('aDoctor'),date=v('aDate'),time=v('aSlot'),reason=v('aReason'),pid=v('aPatient'),id=resId;
    if(!pid||!doc||!time)return toast('Choose a patient, doctor, date and slot.');
    if(reason.length<10)return toast('Reason needs at least 10 characters.');
    let done;
    if(commit(()=>{
      const d=by('doctors',doc);
      if(!d||!by('patients',pid))return 'That record no longer exists.';
      if(!id){const err=book(pid,d,date,time,reason,false);done=book.last;return err}
      const a=by('appointments',id);
      if(!a||a.status!=='Booked')return 'Only booked appointments can be rescheduled.';
      if(at(a.date,a.time)-Date.now()<db.settings.cancel*36e5)return 'The change cutoff has passed.';
      if(!slots(d,date,{skip:id}).includes(time))return 'That slot is not available.';
      if(clash(pid,date,time,d.duration,id))return 'This patient already has an overlapping appointment.';
      const tk=a.date===date&&a.deptId===d.deptId?a.token:token(d.deptId,date);
      note(a,`Rescheduled from ${a.date} ${a.time}`);
      Object.assign(a,{doctorId:d.id,deptId:d.deptId,date,time,dur:d.duration,fee:d.fee,reason,token:tk});
      done=a
    },id?'Appointment rescheduled.':'Appointment confirmed.')){stopResched();showSlip(done)}
  },

  bookForm(e){
    const reason=v('qReason'),d0=v('qDoc');
    if(!d0||!pick)return toast('Choose a doctor and tap a time slot.');
    if(reason.length<10)return toast('Reason needs at least 10 characters.');
    if(commit(()=>book(me,by('doctors',d0),v('qDate'),pick,reason,false),'Appointment confirmed.')){
      pick='';
      $('qReason').value='';
      renderAll();
      showSlip(book.last)
    }
  },

  cancelForm(){
    const id=$('cancelId').value,why=v('cancelReason');
    if(why.length<3)return toast('Enter a cancellation reason.');
    commit(()=>{
      const a=by('appointments',id);
      if(role==='patient'&&(a?.patientId!==me||a.status!=='Booked'))return 'You can only cancel your own booked appointments.';
      if(!a||!['Booked','Arrived'].includes(a.status))return 'This appointment can no longer be cancelled.';
      if(at(a.date,a.time)-Date.now()<db.settings.cancel*36e5)return 'Cancellation cutoff has passed.';
      a.status='Cancelled';
      a.cancelReason=why;
      note(a,'Cancelled: '+why)
    },'Appointment cancelled and slot released.');
    $('cancelBox').close()
  },

  settingsForm(){
    const s={lead:+v('sLead'),cancel:+v('sCancel'),buffer:+v('sBuffer')};
    commit(()=>{
      if(Object.values(s).some(n=>!(n>=0)))return 'Settings cannot be negative.';
      db.settings=s
    },'Settings saved.')
  }
};

const REFS={delPatient:['patients','patientId'],delDoctor:['doctors','doctorId'],delDept:['departments','deptId']};

function ask(text,yes){
  $('askText').textContent=text;
  $('askYes').onclick=()=>{$('askBox').close();db=load();yes()};
  $('askBox').showModal()
}
$('askNo').onclick=()=>$('askBox').close();

function act(name,id){
  db=load();
  if(!may(name,id))return toast('Your role is not allowed to do that.');
  if(REFS[name]){
    const [list,key]=REFS[name];
    return ask('Delete this record?',()=>commit(()=>{
      if(db.appointments.some(a=>a[key]===id))return 'Cannot delete: appointment records are linked to it.';
      if(name==='delDept'&&db.doctors.some(d=>d.deptId===id))return 'Remove or reassign its doctors first.';
      db[list]=db[list].filter(x=>x.id!==id);
      if(name==='delDoctor')['leaves','blocks'].forEach(k=>db[k]=db[k].filter(x=>x.doctorId!==id))
    },'Deleted.'))
  }
  const m=/^del(Leaves|Holidays|Breaks|Blocks)$/.exec(name);
  if(m){
    const k=m[1].toLowerCase();
    return ask('Remove this entry?',()=>commit(()=>{db[k]=db[k].filter(x=>x.id!==id)},'Removed.'))
  }
  if(name==='editPatient'){
    const p=by('patients',id);
    showPage('patients');
    [['patientId','id'],['pName','name'],['pAge','age'],['pGender','gender'],['pPhone','phone'],['pEmail','email'],['pType','type']].forEach(([f,k])=>$(f).value=p[k]??'');
    $('patientFormTitle').textContent='Edit patient';
    return $('patientForm').scrollIntoView()
  }
  if(name==='editDept'){
    const d=by('departments',id);
    $('deptId').value=id;
    $('dName').value=d.name;
    $('dDesc').value=d.desc||'';
    return $('deptForm').scrollIntoView()
  }
  if(name==='editDoctor'){
    const d=by('doctors',id);
    showPage('doctors');
    [['doctorId','id'],['docName','name'],['docDept','deptId'],['docSpec','spec'],['docQual','qual'],['docFee','fee'],['docDuration','duration'],['docLang','lang']].forEach(([f,k])=>$(f).value=d[k]??'');
    $('docActive').checked=d.active;
    $('docPin').value=d.pin||'';
    d.week.forEach((w,i)=>$('wk'+i).value=w);
    return $('doctorForm').scrollIntoView()
  }
  const a=by('appointments',id);
  if(!a)return toast('Record not found.');
  if(name==='slip')return showSlip(a);
  if(name==='details')return showDetails(a);
  if(name==='cancel'){$('cancelId').value=id;$('cancelReason').value='';return $('cancelBox').showModal()}
  if(name==='resched'){
    showPage('appointments');
    resId=id;
    $('resNote').hidden=false;
    $('aPatient').value=a.patientId;
    $('aPatient').disabled=true;
    $('aDept').value=a.deptId;
    fillDoctors();
    $('aDoctor').value=a.doctorId;
    $('aDate').value=a.date;
    $('aReason').value=a.reason;
    findTimes();
    return $('appointmentForm').scrollIntoView()
  }
  const from={Arrived:['Booked'],'In consultation':['Arrived'],Completed:['In consultation'],'No-show':['Booked','Arrived']}[name];
  const run=()=>commit(()=>{
    const x=by('appointments',id);
    if(!x||!from.includes(x.status)||x.date>today()||(role==='doctor'&&x.doctorId!==me))return 'That status change is not allowed.';
    x.status=name;
    note(x,name)
  },'Status updated.');
  name==='No-show'?ask('Mark as no-show?',run):run()
}

function run(form){
  const f=form.id;
  if(!FORMS[f])return;
  db=load();
  if(f!=='loginForm'&&role!=='admin'&&!CAN_FORM[role]?.includes(f))return toast('Your role is not allowed to do that.');
  FORMS[f](form)
}

document.addEventListener('click',e=>{const b=e.target.closest('form button');if(b&&b.type==='submit'){e.preventDefault();run(b.form)}});
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('form input')){e.preventDefault();run(e.target.form)}});
document.addEventListener('submit',e=>e.preventDefault());
document.addEventListener('click',e=>{const b=e.target.closest('[data-slot]');if(b){pick=b.dataset.slot;renderAll()}});
['qDept','qDoc','qDate'].forEach(i=>$(i).addEventListener('change',()=>{pick='';renderAll()}));
document.addEventListener('click',e=>{const b=e.target.closest('[data-act]');if(b)act(b.dataset.act,b.dataset.id)});
$('nav').addEventListener('click',e=>{const b=e.target.closest('button[data-page]');if(b)showPage(b.dataset.page)});
['patientSearch','doctorSearch','appointmentSearch'].forEach(i=>$(i).addEventListener('input',renderAll));
['docDeptFilter','appointmentFilter','appointmentDoctor','appointmentDate'].forEach(i=>$(i).addEventListener('change',renderAll));
$('aDept').addEventListener('change',()=>{fillDoctors();findTimes()});
['aDoctor','aDate'].forEach(i=>$(i).addEventListener('change',()=>findTimes()));
$('findSlots').addEventListener('click',()=>findTimes(true));
$('stopRes').addEventListener('click',stopResched);
$('lRole').addEventListener('change',()=>{
  $('lDocBox').hidden=$('lRole').value!=='doctor';
  $('lPatBox').hidden=$('lRole').value!=='patient';
  $('lPassBox').hidden=$('lRole').value==='patient';
  db=load();
  fill('lDoc',db.doctors.map(d=>[d.id,d.name]),'Select doctor')
});
$('logout').addEventListener('click',signOut);
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-go]');
  if(!b)return;
  showPage(b.dataset.go);
  if(b.dataset.form&&ALLOWED[role]?.includes(b.dataset.go))$(b.dataset.form).scrollIntoView()
});
setInterval(()=>{db=load();renderAll()},60000);

function resetAll(){
  if(role!=='admin')return toast('Only Admin can reset data.');
  ask('This permanently clears all clinic data saved in this browser. Continue?',()=>{
    store.removeItem(KEY);
    db=load();
    stopResched();
    loadSettings();
    renderAll();
    toast('All data has been reset.')
  })
}

window.addEventListener('storage',()=>{db=load();if(role==='doctor'&&!by('doctors',me))signOut();else renderAll()});

db=load();
$('aDate').min=$('blockDate').min=$('qDate').min=today();
loadSettings();
renderAll();
if(store.temp)toast('This window blocks storage: data will be lost on refresh. Open the file in Chrome or Edge.');
if(damaged)toast('Saved data was damaged. A backup copy was kept and the app started empty.');