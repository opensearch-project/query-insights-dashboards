/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import {
  DataSourceManagementPluginSetup,
  DataSourceOption,
  DataSourceSelectableConfig,
} from 'src/plugins/data_source_management/public';
import { AppMountParameters, CoreStart } from '../../../../src/core/public';
import { QueryInsightsDashboardsPluginStartDependencies } from '../types';
import {
  getDataSourceEnabledUrl,
  getDataSourceFromUrl,
  isDataSourceCompatible,
  isWLMDataSourceCompatible,
} from '../utils/datasource-utils';

export interface DataSourceMenuProps {
  dataSourceManagement?: DataSourceManagementPluginSetup;
  depsStart: QueryInsightsDashboardsPluginStartDependencies;
  coreStart: CoreStart;
  params: AppMountParameters;
  setDataSource: React.Dispatch<React.SetStateAction<DataSourceOption>>;
  selectedDataSource: DataSourceOption;
  onManageDataSource: () => void;
  onSelectedDataSource: () => void;
  dataSourcePickerReadOnly: boolean;
  dataSourceFilter?: (dataSource: any) => boolean;
}

export const DataSourceMenu = React.memo(
  (props: DataSourceMenuProps) => {
    const {
      coreStart,
      depsStart,
      dataSourceManagement,
      params,
      setDataSource,
      selectedDataSource,
      onManageDataSource,
      onSelectedDataSource,
      dataSourcePickerReadOnly,
      dataSourceFilter = isDataSourceCompatible,
    } = props;
    const { setHeaderActionMenu } = params;
    const DataSourceMenuComponent = React.useMemo(
      () => dataSourceManagement?.ui.getDataSourceMenu<DataSourceSelectableConfig>(),
      [dataSourceManagement]
    );

    const dataSourceEnabled = !!depsStart.dataSource?.dataSourceEnabled;

    const wrapSetDataSourceWithUpdateUrl = (dataSources: DataSourceOption[]) => {
      // The selector reports an empty selection when the active data source is filtered out,
      // for example an older cluster on a WLM page. Keep the current selection instead of
      // storing an undefined data source.
      const nextDataSource = dataSources?.[0];
      if (!nextDataSource) return;

      // Compare with the URL because Query Insights reads and saves use the URL's data source.
      // The context can already name the reported data source while the URL still names another.
      const dataSourceChanged = (nextDataSource.id ?? '') !== (getDataSourceFromUrl().id ?? '');
      window.history.replaceState({}, '', getDataSourceEnabledUrl(nextDataSource).toString());
      setDataSource(nextDataSource);
      if (dataSourceChanged) {
        onSelectedDataSource();
      }
    };

    return dataSourceEnabled ? (
      <DataSourceMenuComponent
        onManageDataSource={onManageDataSource}
        setMenuMountPoint={setHeaderActionMenu}
        componentType={dataSourcePickerReadOnly ? 'DataSourceView' : 'DataSourceSelectable'}
        componentConfig={{
          onManageDataSource,
          savedObjects: coreStart.savedObjects.client,
          notifications: coreStart.notifications,
          activeOption:
            selectedDataSource?.id || selectedDataSource?.label
              ? [selectedDataSource]
              : [{ id: '', label: 'Local cluster' }],
          onSelectedDataSources: wrapSetDataSourceWithUpdateUrl,
          fullWidth: true,
          dataSourceFilter,
        }}
      />
    ) : null;
  },
  (prevProps, newProps) =>
    prevProps.selectedDataSource.id === newProps.selectedDataSource.id &&
    prevProps.dataSourcePickerReadOnly === newProps.dataSourcePickerReadOnly &&
    prevProps.onSelectedDataSource === newProps.onSelectedDataSource
);

// Query Insights pages list every data source the plugin supports
export const QueryInsightsDataSourceMenu = (
  props: Omit<DataSourceMenuProps, 'dataSourceFilter'>
) => <DataSourceMenu {...props} dataSourceFilter={isDataSourceCompatible} />;

// WLM pages need OpenSearch 3.1.0 or later, so they only list data sources that support WLM
export const WLMDataSourceMenu = (props: Omit<DataSourceMenuProps, 'dataSourceFilter'>) => (
  <DataSourceMenu {...props} dataSourceFilter={isWLMDataSourceCompatible} />
);
