import React from 'react';

interface OpacitySliderProps {
  value: number;
  min?: number;
  label?: string;
  onChange: (value: number) => void;
}

/** Native range input keeps keyboard and accessibility behavior in both overlay views. */
const OpacitySlider: React.FC<OpacitySliderProps> = ({ value, min = 0, label, onChange }) => {
  const progress = Math.max(0, Math.min(100, ((value - min) / (100 - min)) * 100));
  return <input
    className="opacity-slider"
    type="range"
    aria-label={label}
    aria-valuetext={`${value}%`}
    min={min}
    max={100}
    step={1}
    value={value}
    style={{ '--slider-progress': `${progress}%` } as React.CSSProperties}
    onChange={event => onChange(Number(event.target.value))}
  />;
};

export default OpacitySlider;
