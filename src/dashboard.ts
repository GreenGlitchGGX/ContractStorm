import * as http from "http";
import * as fs   from "fs";
import * as path from "path";

const PORT        = 3000;
const RESULTS_DIR = "./results";

// Data struct expected from spray.ts
interface SprayLog {
  timestamp: string;
  totalSent: number;
  totalOk: number;
  totalFailed: number;
  stats: {
    blindSync: { sent: number, ok: number },
    blindAsyncV1: { sent: number, ok: number },
    blindAsyncV2: { sent: number, ok: number },
    blindTransfExec: { sent: number, ok: number }
  };
}

function readLog(): SprayLog | null {
  const logPath = path.join(RESULTS_DIR, "spray_log.json");
  if (!fs.existsSync(logPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(logPath, "utf8")) as SprayLog;
  } catch {
    return null;
  }
}

const HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Contract Storm Dashboard | Guild Wars #4</title>
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;600&display=swap" rel="stylesheet"/>
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{
  --bg:#0a050f;--surface:rgba(20,12,32,.85);--border:rgba(80,50,110,.25);
  --cyan:#23F7DD;--blue:#3B82F6;--purple:#A78BFA;--magenta:#F43F5E;
  --green:#10B981;--amber:#F59E0B;--rose:#F43F5E;
  --text:#E8ECF4;--muted:#8874aB;
}
body{
  background:var(--bg);color:var(--text);font-family:'Space Grotesk',sans-serif;
  min-height:100vh;
  background-image: radial-gradient(ellipse at top, rgba(167,139,250,.08) 0%, transparent 60%);
}
header{
  display:flex;align-items:center;justify-content:space-between;
  padding:16px 32px; border-bottom:1px solid var(--border);
  background:rgba(10,5,15,.8);backdrop-filter:blur(16px);
}
.logo-text h1{font-size:1.2rem;font-weight:700;background:linear-gradient(90deg,var(--cyan),var(--purple));-webkit-background-clip:text;-webkit-text-fill-color:transparent;}
.container{max-width:1200px;margin:40px auto;padding:0 20px}
.hero{text-align:center;margin-bottom:40px}
.hero-count{font-size:5rem;font-weight:700;font-family:'JetBrains Mono';background:linear-gradient(135deg,var(--cyan),var(--purple));-webkit-background-clip:text;-webkit-text-fill-color:transparent;}
.hero-sub{font-size:1rem;color:var(--muted);text-transform:uppercase;letter-spacing:2px}
.tps-bar{display:flex;justify-content:center;gap:30px;margin-top:8px;font-family:'JetBrains Mono';font-size:0.85rem}
.tps-bar span{color:var(--cyan)}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:20px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:24px;text-align:center;transition:transform 0.2s}
.card:hover{transform:translateY(-5px);border-color:var(--purple)}
.card-title{font-size:0.8rem;color:var(--muted);text-transform:uppercase;letter-spacing:1px;margin-bottom:10px}
.card-val{font-size:2.5rem;font-weight:700;font-family:'JetBrains Mono';}
.card-sub{font-size:0.8rem;color:var(--green);margin-top:5px;margin-bottom:15px}
.speedometer-container{position:relative;height:120px;display:flex;justify-content:center}
.line-chart-section{margin-top:40px;background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:24px}
.line-chart-section h2{font-size:0.9rem;color:var(--muted);text-transform:uppercase;letter-spacing:1px;margin-bottom:16px;text-align:center}
.line-chart-container{height:300px;position:relative}
</style>
</head>
<body>
<header>
  <div class="logo-text"><h1>Contract Storm Dashboard</h1></div>
</header>
<div class="container">
  <div class="hero">
    <div class="hero-sub">Total Successful SC Calls</div>
    <div class="hero-count" id="grand-total">0</div>
    <div style="color:var(--muted);margin-top:10px" id="global-stats">0 Sent | 0 Failed</div>
    <div class="tps-bar" id="tps-bar">
      <div>TPS: <span id="tps-current">0</span></div>
      <div>Peak: <span id="tps-peak">0</span></div>
      <div>Avg: <span id="tps-avg">0</span></div>
    </div>
  </div>
  <div class="grid">
    <div class="card">
      <div class="card-title">blindSync</div>
      <div class="card-val" id="sync-ok">0</div>
      <div class="card-sub"><span id="sync-sent">0</span> Sent</div>
      <div class="speedometer-container"><canvas id="sync-chart"></canvas></div>
    </div>
    <div class="card">
      <div class="card-title">blindAsyncV1</div>
      <div class="card-val" id="av1-ok">0</div>
      <div class="card-sub"><span id="av1-sent">0</span> Sent</div>
      <div class="speedometer-container"><canvas id="av1-chart"></canvas></div>
    </div>
    <div class="card">
      <div class="card-title">blindAsyncV2</div>
      <div class="card-val" id="av2-ok">0</div>
      <div class="card-sub"><span id="av2-sent">0</span> Sent</div>
      <div class="speedometer-container"><canvas id="av2-chart"></canvas></div>
    </div>
    <div class="card">
      <div class="card-title">blindTransfExec</div>
      <div class="card-val" id="te-ok">0</div>
      <div class="card-sub"><span id="te-sent">0</span> Sent</div>
      <div class="speedometer-container"><canvas id="te-chart"></canvas></div>
    </div>
  </div>
  <div class="line-chart-section">
    <h2>Live Progress — Successful Calls Over Time</h2>
    <div class="line-chart-container"><canvas id="line-chart"></canvas></div>
  </div>
</div>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js"></script>
<script>
const charts = {};
const maxTarget = 300;

function initChart(id, color) {
  const ctx = document.getElementById(id).getContext('2d');
  charts[id] = new Chart(ctx, {
    type: 'doughnut',
    data: {
      datasets: [{
        data: [0, maxTarget],
        backgroundColor: [color, 'rgba(255,255,255,0.05)'],
        borderWidth: 0,
        borderRadius: 5
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '80%',
      rotation: -90,
      circumference: 180,
      animation: { duration: 800 },
      plugins: { tooltip: { enabled: false }, legend: { display: false } }
    }
  });
}

initChart('sync-chart', '#23F7DD');
initChart('av1-chart', '#3B82F6');
initChart('av2-chart', '#A78BFA');
initChart('te-chart', '#F43F5E');

// Line chart for time-series
const lineCtx = document.getElementById('line-chart').getContext('2d');
const lineChart = new Chart(lineCtx, {
  type: 'line',
  data: {
    labels: [],
    datasets: [
      { label: 'blindSync', data: [], borderColor: '#23F7DD', backgroundColor: 'rgba(35,247,221,0.1)', fill: true, tension: 0.3, pointRadius: 0, borderWidth: 2 },
      { label: 'blindAsyncV1', data: [], borderColor: '#3B82F6', backgroundColor: 'rgba(59,130,246,0.1)', fill: true, tension: 0.3, pointRadius: 0, borderWidth: 2 },
      { label: 'blindAsyncV2', data: [], borderColor: '#A78BFA', backgroundColor: 'rgba(167,139,250,0.1)', fill: true, tension: 0.3, pointRadius: 0, borderWidth: 2 },
      { label: 'blindTransfExec', data: [], borderColor: '#F43F5E', backgroundColor: 'rgba(244,63,94,0.1)', fill: true, tension: 0.3, pointRadius: 0, borderWidth: 2 }
    ]
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    scales: {
      x: { 
        ticks: { color: '#8874aB', maxTicksLimit: 15, font: { size: 10 } },
        grid: { color: 'rgba(80,50,110,0.15)' }
      },
      y: { 
        ticks: { color: '#8874aB', font: { family: 'JetBrains Mono', size: 11 } },
        grid: { color: 'rgba(80,50,110,0.15)' },
        beginAtZero: true
      }
    },
    plugins: {
      legend: { 
        labels: { color: '#E8ECF4', usePointStyle: true, pointStyle: 'circle', padding: 20, font: { size: 12 } }
      }
    },
    animation: { duration: 400 }
  }
});

function getTimeLabel() {
  const now = new Date();
  return now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

async function upd(){
  try{
    const req=await fetch('/api/data');
    const d=await req.json();
    if(!d.totalSent) return;
    
    document.getElementById('grand-total').textContent = d.totalOk;
    document.getElementById('global-stats').textContent = d.totalSent + " Sent | " + d.totalFailed + " Failed";
    
    // TPS display
    if(d.tps) {
      document.getElementById('tps-current').textContent = d.tps.current || 0;
      document.getElementById('tps-peak').textContent = d.tps.peak || 0;
      document.getElementById('tps-avg').textContent = d.tps.average || 0;
    }
    
    const keys = ['blindSync', 'blindAsyncV1', 'blindAsyncV2', 'blindTransfExec'];
    ['sync','av1','av2','te'].forEach((k, idx) => {
      const st = d.stats[keys[idx]];
      document.getElementById(k+'-ok').textContent = st.ok;
      document.getElementById(k+'-sent').textContent = st.sent;
      
      const chart = charts[k+'-chart'];
      const okAmount = Math.min(st.ok, maxTarget);
      const remaining = Math.max(maxTarget - st.ok, 0);
      chart.data.datasets[0].data = [okAmount, remaining];
      chart.update();
    });

    // Update line chart
    lineChart.data.labels.push(getTimeLabel());
    keys.forEach((key, idx) => {
      lineChart.data.datasets[idx].data.push(d.stats[key].ok);
    });
    // Keep max 180 data points (~6 min at 2s intervals)
    if(lineChart.data.labels.length > 180) {
      lineChart.data.labels.shift();
      lineChart.data.datasets.forEach(ds => ds.data.shift());
    }
    lineChart.update();
  }catch(e){}
}
upd(); setInterval(upd, 2000);
</script>
</body>
</html>`;


function serve(req: http.IncomingMessage, res: http.ServerResponse) {
  if (req.url === "/api/data") {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Access-Control-Allow-Origin", "*");
    const log = readLog();
    if (log) res.end(JSON.stringify(log));
    else res.end(JSON.stringify({ totalSent: 0 }));
    return;
  }
  res.setHeader("Content-Type", "text/html");
  res.end(HTML);
}

const server = http.createServer(serve);
server.listen(PORT, () => {
  console.log("\\n[dashboard] Challenge 4: Contract Storm — Live Dashboard");
  console.log("  Open: http://localhost:" + PORT);
  console.log("  Reads: results/spray_log.json every 2s");
});
