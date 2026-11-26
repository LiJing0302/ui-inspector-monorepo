// Loaded in the isolated content-script world before page-action.js.
globalThis.DATA_PROCESSING_TOOLS = [
  {
    id: 'dianping-customers',
    name: '客资导出',
    platform: '大众点评',
    matches: /^https:\/\/e\.dianping\.com\/vg-pc-platform-customer-center\//,
    startLabel: '导出到商机模板',
    mount: { selector: '.btn.btn-download', text: '下载详细表格', placement: 'before' }
  }
];
