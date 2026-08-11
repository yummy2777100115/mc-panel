const {
  createApp,
  computed,
  onMounted,
  onUnmounted,
  reactive,
  ref,
} = Vue;

createApp({
  render: window.YummyOpsRender,
  setup() {
    const api = PanelApi.createApiClient(window.fetch.bind(window));
    const charts = window.YummyOpsCharts;
    const navItems = [
      { name: 'overview', label: '总览', short: '总览', icon: '⌁' },
      { name: 'hosts', label: '主机管理', short: '主机', icon: '▦' },
      { name: 'applications', label: '应用管理', short: '应用', icon: '◇' },
      { name: 'backups', label: '备份文件', short: '备份', icon: '⇩' },
      { name: 'audit', label: '审计日志', short: '审计', icon: '◎' },
    ];
    const titles = Object.fromEntries(navItems.map((item) => [item.name, item.label]));
    const booting = ref(true);
    const setupRequired = ref(false);
    const logged = ref(false);
    const username = ref('');
    const authLoading = ref(false);
    const authError = ref('');
    const authForm = reactive({ username: 'admin', password: '', confirmPassword: '' });
    const page = ref('overview');
    const refreshing = ref(false);
    const hosts = ref([]);
    const selectedHostId = ref(null);
    const dashboard = ref(null);
    const dashboardLoading = ref(false);
    const dashboardError = ref('');
    const trendMetric = ref('cpuPercent');
    const trendOptions = [
      { value: 'cpuPercent', label: 'CPU' },
      { value: 'memoryPercent', label: '内存' },
      { value: 'load1', label: '负载' },
      { value: 'diskUsedPercent', label: '磁盘' },
    ];
    const metrics = reactive({
      cpuPercent: null,
      memoryUsedMb: null,
      memoryTotalMb: null,
      diskUsedPercent: null,
      load1: null,
      uptimeSeconds: null,
      collectedAt: null,
    });
    const mcStatus = reactive({ online: false });
    const logs = ref('');
    const backups = ref([]);
    const audits = ref([]);
    const announcement = ref('');
    const playerName = ref('');
    const playerAction = ref('op');
    const toast = reactive({ visible: false, type: 'success', message: '' });
    const hostModal = reactive({ open: false, id: null, saving: false });
    const hostForm = reactive({
      name: '', address: '', port: 22, username: 'panel', keyPath: '/run/secrets/panel_ssh_key',
    });
    const confirmModal = reactive({ open: false, title: '', message: '', callback: null });
    let toastTimer;
    let pollTimer;

    const currentTitle = computed(() => titles[page.value] || '控制台');
    const selectedHost = computed(() => (
      hosts.value.find((host) => host.id === Number(selectedHostId.value)) || null
    ));
    const memoryPercent = computed(() => {
      if (!metrics.memoryTotalMb) return 0;
      return clampPercent((metrics.memoryUsedMb / metrics.memoryTotalMb) * 100);
    });
    const memoryLabel = computed(() => (
      metrics.memoryUsedMb == null ? '—' : `${(metrics.memoryUsedMb / 1024).toFixed(1)} GB`
    ));
    const uptimeLabel = computed(() => {
      if (metrics.uptimeSeconds == null) return '—';
      const days = Math.floor(metrics.uptimeSeconds / 86400);
      const hours = Math.floor((metrics.uptimeSeconds % 86400) / 3600);
      return days > 0 ? `${days}天 ${hours}小时` : `${hours}小时`;
    });
    const chartSegments = computed(() => charts.buildSegments(
      dashboard.value?.series || [],
      trendMetric.value,
      960,
      240,
    ));
    const freshnessLabel = computed(() => ({
      fresh: '数据正常',
      stale: '数据延迟',
      empty: '等待首份数据',
    }[dashboard.value?.freshness] || '尚未连接'));
    const freshnessClass = computed(() => `freshness-${dashboard.value?.freshness || 'empty'}`);
    const freshnessDescription = computed(() => ({
      fresh: `最近更新于 ${formatTime(dashboard.value?.current?.collectedAt)}`,
      stale: `最后成功采集于 ${formatTime(dashboard.value?.current?.collectedAt)}`,
      empty: '后台采样器会在服务启动后自动采集',
    }[dashboard.value?.freshness] || '添加并选择一台 Ubuntu 主机'));
    const trendTitle = computed(() => (
      trendOptions.find((item) => item.value === trendMetric.value)?.label || '资源'
    ));
    const minecraftService = computed(() => (
      dashboard.value?.services?.find((item) => item.id === 'minecraft') || null
    ));

    function notify(message, type = 'success') {
      clearTimeout(toastTimer);
      toast.message = message;
      toast.type = type;
      toast.visible = true;
      toastTimer = setTimeout(() => { toast.visible = false; }, 3200);
    }

    function friendlyError(error) {
      const messages = {
        AUTH_REQUIRED: '登录状态已失效，请重新登录',
        INVALID_CREDENTIALS: '账号或密码错误',
        RATE_LIMITED: '登录尝试过多，请稍后再试',
        INVALID_HOST: '主机配置格式不正确',
        SSH_AUTH_FAILED: 'SSH 密钥认证失败',
        SSH_CONNECTION_FAILED: '无法连接到目标主机',
        BACKUP_NAME_INVALID: '备份文件名不安全',
      };
      return messages[error.code] || error.message || '请求失败，请稍后重试';
    }

    async function boot() {
      try {
        const setup = await api.get('/api/setup');
        setupRequired.value = setup.required;
        if (!setup.required) {
          try {
            const session = await api.get('/api/session');
            username.value = session.username;
            logged.value = true;
            await refreshAll();
          } catch (error) {
            if (error.status !== 401) throw error;
          }
        }
      } catch (error) {
        authError.value = friendlyError(error);
      } finally {
        booting.value = false;
      }
    }

    async function submitAuth() {
      authError.value = '';
      if (setupRequired.value && authForm.password !== authForm.confirmPassword) {
        authError.value = '两次输入的密码不一致';
        return;
      }
      authLoading.value = true;
      try {
        const credentials = { username: authForm.username, password: authForm.password };
        if (setupRequired.value) {
          await api.post('/api/setup', credentials);
          setupRequired.value = false;
        }
        const session = await api.post('/api/login', credentials);
        username.value = session.username;
        authForm.password = '';
        authForm.confirmPassword = '';
        logged.value = true;
        await refreshAll();
      } catch (error) {
        authError.value = friendlyError(error);
      } finally {
        authLoading.value = false;
      }
    }

    async function logout() {
      try { await api.post('/api/logout'); } catch (error) { /* session may already be gone */ }
      logged.value = false;
      username.value = '';
      hosts.value = [];
      selectedHostId.value = null;
    }

    async function loadHosts() {
      const response = await api.get('/api/hosts');
      hosts.value = response.hosts;
      if (!hosts.value.some((host) => host.id === Number(selectedHostId.value))) {
        selectedHostId.value = hosts.value[0]?.id || null;
      }
    }

    function resetCurrentMetrics() {
      Object.assign(metrics, {
        cpuPercent: null,
        memoryUsedMb: null,
        memoryTotalMb: null,
        diskUsedPercent: null,
        load1: null,
        uptimeSeconds: null,
        collectedAt: null,
      });
      mcStatus.online = false;
    }

    async function loadDashboard() {
      if (!selectedHostId.value) {
        dashboard.value = null;
        dashboardError.value = '';
        resetCurrentMetrics();
        return;
      }
      const hostId = Number(selectedHostId.value);
      if (dashboard.value?.host?.id !== hostId) {
        dashboard.value = null;
        resetCurrentMetrics();
      }
      dashboardLoading.value = true;
      try {
        const response = await api.get(`/api/hosts/${hostId}/dashboard?window=24h`);
        dashboard.value = response;
        dashboardError.value = '';
        if (response.current) Object.assign(metrics, response.current);
        else resetCurrentMetrics();
        mcStatus.online = response.services.some(
          (item) => item.id === 'minecraft' && item.state === 'running',
        );
      } catch (error) {
        dashboardError.value = friendlyError(error);
        if (!dashboard.value) resetCurrentMetrics();
      } finally {
        dashboardLoading.value = false;
      }
    }

    async function loadLogs() {
      if (!selectedHostId.value) return;
      try {
        const response = await api.get(`/api/hosts/${selectedHostId.value}/apps/minecraft/logs`);
        logs.value = response.log;
      } catch (error) {
        logs.value = `日志暂不可用：${friendlyError(error)}`;
      }
    }

    async function loadBackups() {
      if (!selectedHostId.value) { backups.value = []; return; }
      try {
        const response = await api.get(`/api/hosts/${selectedHostId.value}/apps/minecraft/backups`);
        backups.value = response.backups;
      } catch (error) {
        backups.value = [];
      }
    }

    async function loadAudits() {
      try {
        const response = await api.get('/api/audits?limit=100');
        audits.value = response.events;
      } catch (error) {
        audits.value = [];
      }
    }

    async function loadHostData() {
      await Promise.allSettled([loadDashboard(), loadLogs(), loadBackups()]);
    }

    async function refreshAll() {
      if (!logged.value) return;
      refreshing.value = true;
      try {
        await loadHosts();
        await Promise.allSettled([loadHostData(), loadAudits()]);
      } catch (error) {
        if (error.status === 401) await logout();
        else notify(friendlyError(error), 'error');
      } finally {
        refreshing.value = false;
      }
    }

    function selectHost(hostId) {
      selectedHostId.value = hostId;
      loadHostData();
    }

    function openHostModal(host = null) {
      hostModal.id = host?.id || null;
      Object.assign(hostForm, host ? {
        name: host.name,
        address: host.address,
        port: host.port,
        username: host.username,
        keyPath: '',
      } : {
        name: '', address: '', port: 22, username: 'panel', keyPath: '/run/secrets/panel_ssh_key',
      });
      hostModal.open = true;
    }

    async function saveHost() {
      hostModal.saving = true;
      try {
        const payload = { ...hostForm };
        if (hostModal.id && !payload.keyPath) delete payload.keyPath;
        if (hostModal.id) await api.put(`/api/hosts/${hostModal.id}`, payload);
        else await api.post('/api/hosts', payload);
        hostModal.open = false;
        notify(hostModal.id ? '主机配置已更新' : '主机已添加');
        await refreshAll();
      } catch (error) {
        notify(friendlyError(error), 'error');
      } finally {
        hostModal.saving = false;
      }
    }

    async function checkHost(host) {
      try {
        await api.post(`/api/hosts/${host.id}/check`);
        notify(`${host.name} SSH 连接正常`);
      } catch (error) {
        notify(friendlyError(error), 'error');
      }
    }

    function openConfirm(title, message, callback) {
      Object.assign(confirmModal, { open: true, title, message, callback });
    }

    function confirmAction() {
      const callback = confirmModal.callback;
      confirmModal.open = false;
      confirmModal.callback = null;
      callback?.();
    }

    function askDeleteHost(host) {
      openConfirm('删除受管主机？', `将移除 ${host.name} 的面板配置，不会删除远程服务器。`, async () => {
        try {
          await api.delete(`/api/hosts/${host.id}`);
          notify('主机已移除');
          await refreshAll();
        } catch (error) {
          notify(friendlyError(error), 'error');
        }
      });
    }

    function askAction(action) {
      const title = action === 'stop' ? '停止 Minecraft？' : '重新启动 Minecraft？';
      const message = action === 'stop'
        ? '在线玩家将被断开，世界会先执行正常停止流程。'
        : '服务将短暂离线并在约 10 秒后重新启动。';
      openConfirm(title, message, () => runAction(action));
    }

    async function runAction(action, payload = {}) {
      if (!selectedHostId.value) { notify('请先添加并选择主机', 'error'); return; }
      try {
        await api.post(`/api/hosts/${selectedHostId.value}/apps/minecraft/actions`, {
          action, ...payload,
        });
        notify(`操作已完成：${action}`);
        await Promise.allSettled([loadDashboard(), loadLogs(), loadAudits()]);
      } catch (error) {
        notify(friendlyError(error), 'error');
      }
    }

    async function sendAnnouncement() {
      const message = announcement.value;
      if (!message) return;
      await runAction('say', { message });
      announcement.value = '';
    }

    async function runPlayerAction() {
      const player = playerName.value;
      if (!player) return;
      await runAction(playerAction.value, { player });
      playerName.value = '';
    }

    async function createBackup() {
      if (!selectedHostId.value) { notify('请先添加并选择主机', 'error'); return; }
      try {
        const response = await api.post(
          `/api/hosts/${selectedHostId.value}/apps/minecraft/backups`,
        );
        notify(`备份已创建：${response.filename}`);
        await Promise.all([loadBackups(), loadAudits()]);
      } catch (error) {
        notify(friendlyError(error), 'error');
      }
    }

    async function downloadBackup(filename) {
      try {
        const blob = await api.download(
          `/api/hosts/${selectedHostId.value}/apps/minecraft/backups/${encodeURIComponent(filename)}`,
        );
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        anchor.click();
        URL.revokeObjectURL(url);
        notify('备份下载已开始');
      } catch (error) {
        notify(friendlyError(error), 'error');
      }
    }

    function clampPercent(value) {
      return Number.isFinite(Number(value)) ? Math.min(Math.max(Number(value), 0), 100) : 0;
    }
    function metric(value, suffix) {
      return value == null || !Number.isFinite(Number(value)) ? '—' : `${Number(value).toFixed(1)}${suffix}`;
    }
    function formatBytes(bytes) {
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
      if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
      return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
    }
    function formatTime(value) {
      if (!value) return '—';
      return new Intl.DateTimeFormat('zh-CN', {
        month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
      }).format(new Date(value));
    }
    function miniSegments(metricKey) {
      return charts.buildSegments(dashboard.value?.series || [], metricKey, 160, 44);
    }
    function serviceStateLabel(state) {
      return {
        running: '运行中',
        stopped: '已停止',
        error: '异常',
        unknown: '未知',
      }[state] || '未知';
    }
    function serviceStateDescription(item) {
      if (!item) return '尚未检查';
      if (item.state === 'running') return '服务响应正常';
      if (item.state === 'stopped') return '服务当前未运行';
      if (item.state === 'error') return '服务需要检查';
      return '暂时无法确认状态';
    }
    function eventTitle(event) {
      if (event.kind === 'metric-failure') return '主机指标采集失败';
      return auditLabel(event.action);
    }
    function eventDescription(event) {
      if (event.kind === 'metric-failure') return event.code || 'METRICS_COLLECTION_FAILED';
      return detailText(event.detail) || (event.outcome === 'success' ? '操作完成' : '操作失败');
    }
    function detailText(detail) {
      return Object.values(detail || {}).join(' · ');
    }
    function auditLabel(action) {
      const labels = {
        'auth.setup': '管理员初始化', 'auth.login': '管理员登录', 'auth.logout': '管理员退出',
        'host.create': '添加主机', 'host.update': '更新主机', 'host.delete': '删除主机',
        'host.check': '检测连接', 'minecraft.action': 'Minecraft 操作',
        'backup.create': '创建备份', 'backup.download': '下载备份',
      };
      return labels[action] || action;
    }

    onMounted(() => {
      boot();
      pollTimer = setInterval(() => {
        if (logged.value && selectedHostId.value) {
          Promise.allSettled([loadDashboard()]);
        }
      }, 60_000);
    });
    onUnmounted(() => {
      clearInterval(pollTimer);
      clearTimeout(toastTimer);
    });

    return {
      announcement, askAction, askDeleteHost, auditLabel, audits, authError, authForm,
      authLoading, backups, booting, checkHost, clampPercent, confirmAction, confirmModal,
      chartSegments, createBackup, currentTitle, dashboard, dashboardError, dashboardLoading,
      detailText, downloadBackup, eventDescription, eventTitle, formatBytes, formatTime,
      freshnessClass, freshnessDescription, freshnessLabel,
      hostForm, hostModal, hosts, loadHostData, loadLogs, logged, logs, logout, mcStatus,
      memoryLabel, memoryPercent, metric, metrics, minecraftService, miniSegments, navItems,
      notify, openHostModal, page,
      playerAction, playerName, refreshing, refreshAll, runAction, runPlayerAction,
      saveHost, selectHost, selectedHost, selectedHostId, sendAnnouncement, serviceStateDescription,
      serviceStateLabel, setupRequired, submitAuth, toast, trendMetric, trendOptions, trendTitle,
      uptimeLabel, username,
    };
  },
}).mount('#app');
