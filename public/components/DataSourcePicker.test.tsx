/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { render } from '@testing-library/react';
import {
  DataSourceOption,
  DataSourceSelectableConfig,
} from 'src/plugins/data_source_management/public';
import { DataSourceMenu } from './DataSourcePicker';
import { getDataSourceFromUrl } from '../utils/datasource-utils';

const sourceA = { id: 'source-a', label: 'Source A' };
const sourceB = { id: 'source-b', label: 'Source B' };
const setDataSource = jest.fn();
let componentConfig: DataSourceSelectableConfig;
const getDataSourceMenu = jest.fn(() => {
  const MockDataSourceMenu = (props: { componentConfig: DataSourceSelectableConfig }) => {
    componentConfig = props.componentConfig;
    return null;
  };
  return MockDataSourceMenu;
});

const menuProps = {
  dataSourceManagement: { ui: { getDataSourceMenu } },
  depsStart: { dataSource: { dataSourceEnabled: true } },
  coreStart: { savedObjects: { client: {} }, notifications: {} },
  params: { setHeaderActionMenu: undefined },
  setDataSource,
  selectedDataSource: sourceA,
  onManageDataSource: jest.fn(),
  dataSourcePickerReadOnly: false,
} as any;
const dataSourceMenu = (onSelectedDataSource: () => void) => (
  <DataSourceMenu {...menuProps} onSelectedDataSource={onSelectedDataSource} />
);

// Like DataSourceSelectable, which reports its active option once the data sources load.
const reportSelection = (dataSource: DataSourceOption) =>
  componentConfig.onSelectedDataSources([dataSource]);

const setUrlDataSource = (dataSource?: DataSourceOption) => {
  window.history.replaceState(
    {},
    '',
    dataSource ? `/?dataSource=${encodeURIComponent(JSON.stringify(dataSource))}` : '/'
  );
};

describe('DataSourceMenu', () => {
  beforeEach(() => {
    setUrlDataSource();
  });

  it('ignores picker initialization and does not remount when the callback changes', () => {
    setUrlDataSource(sourceA);
    const firstSelectionCallback = jest.fn();
    const latestSelectionCallback = jest.fn();
    const { rerender } = render(dataSourceMenu(firstSelectionCallback));
    reportSelection(sourceA);
    expect(firstSelectionCallback).not.toHaveBeenCalled();

    rerender(dataSourceMenu(latestSelectionCallback));
    reportSelection(sourceB);

    expect(getDataSourceMenu).toHaveBeenCalledTimes(1);
    expect(latestSelectionCallback).toHaveBeenCalledTimes(1);
    expect(setDataSource).toHaveBeenLastCalledWith(sourceB);
  });

  it('reloads when the picker reports the selected data source while the URL names another', () => {
    const onSelectedDataSource = jest.fn();
    render(dataSourceMenu(onSelectedDataSource));

    reportSelection(sourceA);
    expect(getDataSourceFromUrl()).toEqual(sourceA);
    expect(setDataSource).toHaveBeenCalledWith(sourceA);
    expect(onSelectedDataSource).toHaveBeenCalledTimes(1);

    reportSelection(sourceA);
    expect(onSelectedDataSource).toHaveBeenCalledTimes(1);
  });
});
