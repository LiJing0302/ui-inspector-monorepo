import React from 'react';

const CollapseChevron: React.FC<{ collapsed: boolean }> = ({ collapsed }) => (
  <svg className="panel-collapse-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={collapsed ? 'M6 3.5 10.5 8 6 12.5' : 'M3.5 6 8 10.5 12.5 6'} />
  </svg>
);

export default CollapseChevron;
